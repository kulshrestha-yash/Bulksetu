const express = require('express');
const { z } = require('zod');
const Order = require('../models/Order');
const Product = require('../models/Product');
const User = require('../models/User');
const StoreSettings = require('../models/StoreSettings');
const { protect, requireAdmin } = require('../middleware/auth');
const validate = require('../middleware/validate');
const { createRazorpayRefund } = require('../utils/razorpay');
const { notifyOrderEvent } = require('../utils/notifications');

const router = express.Router();

// All admin routes require authenticated admin role
router.use(protect, requireAdmin);

const productSchema = z.object({
  sku: z.string().min(2).max(40),
  name: z.string().min(2).max(180),
  slug: z.string().min(2).max(180).optional(),
  category: z.enum([
    'Rice & Grains',
    'Pulses & Dal',
    'Edible Oils & Ghee',
    'Spices & Masala',
    'Sugar & Salt',
    'Flour & Besan',
  ]),
  description: z.string().max(2000).optional().default(''),
  unit: z.enum(['kg', 'litre']).default('kg'),
  packSize: z.string().min(2).max(80),
  moq: z.number().int().min(1),
  basePrice: z.number().min(0),
  priceSlabs: z
    .array(
      z.object({
        minQty: z.number().int().min(1),
        maxQty: z.number().int().min(1).nullable().optional(),
        price: z.number().min(0),
      })
    )
    .min(1),
  hsnCode: z.string().min(4).max(12),
  gstRate: z.number().min(0).max(28),
  stockQty: z.number().int().min(0),
  supplierName: z.string().min(2).max(150),
  supplierLocation: z.string().min(2).max(100),
  supplierState: z.string().min(2).max(80),
  supplierType: z.enum(['Manufacturer', 'Wholesaler', 'Distributor']).default('Manufacturer'),
  verifiedSupplier: z.boolean().optional().default(true),
  isFeatured: z.boolean().optional().default(false),
  isActive: z.boolean().optional().default(true),
});

const settingsSchema = z.object({
  businessName: z.string().min(2).max(150),
  gstin: z.string().min(10).max(15),
  address: z.string().min(5).max(300),
  state: z.string().min(2).max(80),
  supportEmail: z.string().email(),
  supportPhone: z.string().min(8).max(25),
  advancePercent: z.number().min(5).max(100),
  freeDeliveryThreshold: z.number().min(0),
  standardDeliveryFee: z.number().min(0),
  expressDeliveryFee: z.number().min(0),
  invoicePrefix: z.string().min(2).max(20),
});

/**
 * GET /api/admin/dashboard
 * Overview KPIs for Admin Dashboard
 */
router.get('/dashboard', async (_req, res, next) => {
  try {
    const [orders, productCount, activeBuyers] = await Promise.all([
      Order.find({ status: { $ne: 'AWAITING_ADVANCE' } }).lean(),
      Product.countDocuments(),
      User.countDocuments({ role: 'buyer' }),
    ]);

    let totalGmv = 0;
    let totalCollected = 0;
    let pendingBalanceReceivable = 0;
    let pendingApprovals = 0;
    let openRequests = 0;

    for (const o of orders) {
      if (!['CANCELLED', 'RETURNED'].includes(o.status)) {
        totalGmv += o.grandTotal;
      }
      if (o.advancePayment.status === 'PAID') totalCollected += o.advancePayment.amount;
      if (o.balancePayment.status === 'PAID') totalCollected += o.balancePayment.amount;
      if (
        o.advancePayment.status === 'PAID' &&
        o.balancePayment.status !== 'PAID' &&
        !['CANCELLED', 'RETURNED'].includes(o.status)
      ) {
        pendingBalanceReceivable += o.balancePayment.amount;
      }
      if (o.status === 'PENDING_ADMIN_APPROVAL') pendingApprovals += 1;
      if (['CANCEL_REQUESTED', 'RETURN_REQUESTED'].includes(o.status)) openRequests += 1;
    }

    res.json({
      kpis: {
        totalOrders: orders.length,
        totalGmv: Math.round(totalGmv * 100) / 100,
        totalCollected: Math.round(totalCollected * 100) / 100,
        pendingBalanceReceivable: Math.round(pendingBalanceReceivable * 100) / 100,
        pendingApprovals,
        openRequests,
        productCount,
        activeBuyers,
      },
    });
  } catch (err) {
    next(err);
  }
});

/**
 * GET /api/admin/orders
 */
router.get('/orders', async (req, res, next) => {
  try {
    const filter = { status: { $ne: 'AWAITING_ADVANCE' } };
    if (req.query.status && req.query.status !== 'ALL') {
      filter.status = req.query.status;
    }
    const orders = await Order.find(filter)
      .populate('buyer', 'businessName ownerName email phone gstin')
      .sort({ createdAt: -1 })
      .lean();
    res.json({ orders });
  } catch (err) {
    next(err);
  }
});

/**
 * POST /api/admin/orders/:id/approve-unlock
 * Core workflow: Admin approves the 10%-paid order request & unlocks 90% payment
 * so the buyer can pay before or after delivery.
 */
router.post('/orders/:id/approve-unlock', async (req, res, next) => {
  try {
    const order = await Order.findById(req.params.id).populate('buyer');
    if (!order) return res.status(404).json({ error: 'Order not found.' });
    if (order.advancePayment.status !== 'PAID') {
      return res.status(400).json({ error: '10% advance has not been paid yet.' });
    }

    order.status = 'CONFIRMED';
    order.balancePayment.unlocked = true;
    order.balancePayment.unlockedAt = new Date();
    if (order.balancePayment.status === 'LOCKED') {
      order.balancePayment.status = 'PENDING';
    }
    if (req.body.adminNotes) order.adminNotes = req.body.adminNotes;
    order.auditLog.push({
      action: 'ADMIN_APPROVED_UNLOCKED_90',
      actor: req.user.email,
      note: 'Order approved by Admin; 90% balance payment unlocked for buyer (payable before or after delivery).',
    });
    await order.save();

    notifyOrderEvent({ user: order.buyer, order, eventType: 'BALANCE_UNLOCKED' });
    res.json({ order });
  } catch (err) {
    next(err);
  }
});

/**
 * PATCH /api/admin/orders/:id/status
 * Admin updates order fulfillment status (CONFIRMED, DELIVERED, COMPLETED)
 */
router.patch('/orders/:id/status', async (req, res, next) => {
  try {
    const allowed = ['CONFIRMED', 'DELIVERED', 'COMPLETED'];
    const { status, adminNotes } = req.body;
    if (!allowed.includes(status)) {
      return res.status(400).json({ error: 'Invalid status transition.' });
    }
    const order = await Order.findById(req.params.id);
    if (!order) return res.status(404).json({ error: 'Order not found.' });

    order.status = status;
    if (adminNotes !== undefined) order.adminNotes = adminNotes;
    // Ensure 90% is unlocked if moved to DELIVERED
    if (status === 'DELIVERED' && !order.balancePayment.unlocked) {
      order.balancePayment.unlocked = true;
      order.balancePayment.unlockedAt = new Date();
      if (order.balancePayment.status === 'LOCKED') order.balancePayment.status = 'PENDING';
    }
    order.auditLog.push({
      action: `STATUS_${status}`,
      actor: req.user.email,
      note: adminNotes || `Order marked ${status}`,
    });
    await order.save();
    res.json({ order });
  } catch (err) {
    next(err);
  }
});

/**
 * POST /api/admin/orders/:id/cancel-decision
 */
router.post('/orders/:id/cancel-decision', async (req, res, next) => {
  try {
    const { decision, adminNote = '' } = req.body;
    if (!['APPROVED', 'REJECTED'].includes(decision)) {
      return res.status(400).json({ error: 'Decision must be APPROVED or REJECTED.' });
    }
    const order = await Order.findById(req.params.id).populate('buyer');
    if (!order) return res.status(404).json({ error: 'Order not found.' });

    order.cancelRequest.status = decision;
    order.cancelRequest.resolvedAt = new Date();
    order.cancelRequest.adminNote = adminNote;

    if (decision === 'APPROVED') {
      order.status = 'CANCELLED';
      for (const item of order.items) {
        await Product.findByIdAndUpdate(item.product, { $inc: { stockQty: item.quantity } });
      }
    } else {
      order.status = order.balancePayment.unlocked ? 'CONFIRMED' : 'PENDING_ADMIN_APPROVAL';
    }

    order.auditLog.push({
      action: `CANCEL_${decision}`,
      actor: req.user.email,
      note: adminNote || `Cancellation ${decision}`,
    });
    await order.save();

    notifyOrderEvent({
      user: order.buyer,
      order,
      eventType: 'CANCEL_UPDATED',
      extraNote: adminNote,
    });
    res.json({ order });
  } catch (err) {
    next(err);
  }
});

/**
 * POST /api/admin/orders/:id/return-decision
 */
router.post('/orders/:id/return-decision', async (req, res, next) => {
  try {
    const { decision, adminNote = '' } = req.body;
    if (!['APPROVED', 'REJECTED'].includes(decision)) {
      return res.status(400).json({ error: 'Decision must be APPROVED or REJECTED.' });
    }
    const order = await Order.findById(req.params.id).populate('buyer');
    if (!order) return res.status(404).json({ error: 'Order not found.' });

    order.returnRequest.status = decision;
    order.returnRequest.resolvedAt = new Date();
    order.returnRequest.adminNote = adminNote;

    if (decision === 'APPROVED') {
      order.status = 'RETURNED';
      for (const item of order.items) {
        await Product.findByIdAndUpdate(item.product, { $inc: { stockQty: item.quantity } });
      }
    } else {
      order.status = order.paymentStatus === 'PAID_IN_FULL' ? 'COMPLETED' : 'DELIVERED';
    }

    order.auditLog.push({
      action: `RETURN_${decision}`,
      actor: req.user.email,
      note: adminNote || `Return ${decision}`,
    });
    await order.save();

    notifyOrderEvent({
      user: order.buyer,
      order,
      eventType: 'RETURN_UPDATED',
      extraNote: adminNote,
    });
    res.json({ order });
  } catch (err) {
    next(err);
  }
});

/**
 * POST /api/admin/orders/:id/refund
 * Processes Razorpay refund for cancelled/returned order
 */
router.post('/orders/:id/refund', async (req, res, next) => {
  try {
    const order = await Order.findById(req.params.id).populate('buyer');
    if (!order) return res.status(404).json({ error: 'Order not found.' });

    const maxRefundable =
      (order.advancePayment.status === 'PAID' ? order.advancePayment.amount : 0) +
      (order.balancePayment.status === 'PAID' ? order.balancePayment.amount : 0);

    const refundAmount = Number(req.body.amount || maxRefundable);
    if (refundAmount <= 0 || refundAmount > maxRefundable) {
      return res.status(400).json({
        error: `Refund amount must be between ₹1 and collected amount ₹${maxRefundable}.`,
      });
    }

    const paymentId =
      order.balancePayment.razorpayPaymentId || order.advancePayment.razorpayPaymentId;

    const rzpRefund = await createRazorpayRefund({
      paymentId,
      amountInr: refundAmount,
      notes: { orderNumber: order.orderNumber, reason: req.body.note || 'Admin refund' },
    });

    order.refund = {
      status: 'PROCESSED',
      amount: refundAmount,
      razorpayRefundId: rzpRefund.id,
      processedAt: new Date(),
      note: req.body.note || 'Refund processed by Admin',
    };
    order.paymentStatus = refundAmount >= maxRefundable ? 'REFUNDED' : 'PARTIALLY_REFUNDED';
    order.auditLog.push({
      action: 'REFUND_PROCESSED',
      actor: req.user.email,
      note: `Refunded ₹${refundAmount} (Ref: ${rzpRefund.id})`,
    });
    await order.save();

    notifyOrderEvent({
      user: order.buyer,
      order,
      eventType: 'REFUND_PROCESSED',
      extraNote: order.refund.note,
    });
    res.json({ order });
  } catch (err) {
    next(err);
  }
});

/**
 * Product Catalog CRUD — Everything editable from Admin Dashboard
 */
router.get('/products', async (_req, res, next) => {
  try {
    const products = await Product.find().sort({ createdAt: -1 }).lean();
    res.json({ products });
  } catch (err) {
    next(err);
  }
});

router.post('/products', validate(productSchema), async (req, res, next) => {
  try {
    const slug =
      req.body.slug ||
      req.body.name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/(^-|-$)/g, '');
    const product = await Product.create({ ...req.body, slug });
    res.status(201).json({ product });
  } catch (err) {
    next(err);
  }
});

router.put('/products/:id', validate(productSchema), async (req, res, next) => {
  try {
    const product = await Product.findByIdAndUpdate(req.params.id, req.body, {
      new: true,
      runValidators: true,
    });
    if (!product) return res.status(404).json({ error: 'Product not found.' });
    res.json({ product });
  } catch (err) {
    next(err);
  }
});

router.delete('/products/:id', async (req, res, next) => {
  try {
    const product = await Product.findByIdAndDelete(req.params.id);
    if (!product) return res.status(404).json({ error: 'Product not found.' });
    res.json({ message: 'Product deleted permanently.' });
  } catch (err) {
    next(err);
  }
});

/**
 * Store & GST Settings Editor
 */
router.get('/settings', async (_req, res, next) => {
  try {
    const settings = await StoreSettings.getSettings();
    res.json({ settings });
  } catch (err) {
    next(err);
  }
});

router.put('/settings', validate(settingsSchema), async (req, res, next) => {
  try {
    const settings = await StoreSettings.findOneAndUpdate(
      { singletonKey: 'GLOBAL_SETTINGS' },
      req.body,
      { new: true, upsert: true, runValidators: true }
    );
    res.json({ settings });
  } catch (err) {
    next(err);
  }
});

/**
 * Buyers Directory
 */
router.get('/users', async (_req, res, next) => {
  try {
    const users = await User.find({ role: 'buyer' }).select('-password').sort({ createdAt: -1 }).lean();
    res.json({ users });
  } catch (err) {
    next(err);
  }
});

router.patch('/users/:id/toggle', async (req, res, next) => {
  try {
    const user = await User.findById(req.params.id);
    if (!user || user.role === 'admin') {
      return res.status(404).json({ error: 'Buyer not found.' });
    }
    user.isActive = !user.isActive;
    if (!user.isActive) user.tokenVersion = (user.tokenVersion || 0) + 1;
    await user.save();
    res.json({ user: { id: user._id, isActive: user.isActive } });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
