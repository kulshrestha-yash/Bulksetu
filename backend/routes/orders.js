const express = require('express');
const crypto = require('crypto');
const { z } = require('zod');
const Order = require('../models/Order');
const Product = require('../models/Product');
const StoreSettings = require('../models/StoreSettings');
const { protect } = require('../middleware/auth');
const { paymentLimiter } = require('../middleware/security');
const validate = require('../middleware/validate');
const { calculateOrderTotals } = require('../utils/gstCalculator');
const {
  createRazorpayOrder,
  verifyPaymentSignature,
  verifyWebhookSignature,
} = require('../utils/razorpay');
const { notifyOrderEvent } = require('../utils/notifications');
const { streamGstInvoicePdf } = require('../utils/pdfInvoice');

const router = express.Router();

const createOrderSchema = z.object({
  items: z
    .array(
      z.object({
        productId: z.string().regex(/^[a-f\d]{24}$/i, 'Invalid product ID'),
        quantity: z.number().int().positive(),
      })
    )
    .min(1, 'Cart cannot be empty'),
  shippingAddress: z.object({
    businessName: z.string().min(2).max(150),
    contactName: z.string().min(2).max(100),
    phone: z.string().min(10).max(20),
    line1: z.string().min(4).max(250),
    landmark: z.string().max(120).optional().default(''),
    city: z.string().min(2).max(80),
    state: z.string().min(2).max(80),
    pincode: z.string().regex(/^[1-9][0-9]{5}$/, 'Invalid 6-digit Indian pincode'),
    gstin: z.string().max(15).optional().default(''),
  }),
  deliverySpeed: z.enum(['standard', 'express']).optional().default('standard'),
  poNumber: z.string().max(60).optional().default(''),
  deliveryInstructions: z.string().max(400).optional().default(''),
});

const previewSchema = z.object({
  items: z
    .array(
      z.object({
        productId: z.string().regex(/^[a-f\d]{24}$/i),
        quantity: z.number().int().positive(),
      })
    )
    .min(1),
  buyerState: z.string().optional().default('Maharashtra'),
  deliverySpeed: z.enum(['standard', 'express']).optional().default('standard'),
});

const verifyPaymentSchema = z.object({
  razorpayOrderId: z.string().min(4),
  razorpayPaymentId: z.string().min(4),
  razorpaySignature: z.string().min(4),
  method: z.string().max(40).optional().default('Razorpay'),
});

const reasonSchema = z.object({
  reason: z.string().min(5, 'Please provide a clear reason (min 5 chars)').max(500),
});

async function loadAndValidateLineItems(itemsInput, checkStock = true) {
  const ids = itemsInput.map((i) => i.productId);
  const products = await Product.find({ _id: { $in: ids }, isActive: true });
  const productMap = new Map(products.map((p) => [String(p._id), p]));

  const lineInputs = [];
  for (const item of itemsInput) {
    const product = productMap.get(item.productId);
    if (!product) {
      const err = new Error('One or more products are unavailable.');
      err.statusCode = 400;
      throw err;
    }
    if (item.quantity < product.moq) {
      const err = new Error(
        `Minimum order quantity (MOQ) for ${product.name} is ${product.moq} ${product.unit}.`
      );
      err.statusCode = 400;
      throw err;
    }
    if (checkStock && item.quantity > product.stockQty) {
      const err = new Error(
        `Insufficient stock for ${product.name}. Available: ${product.stockQty} ${product.unit}.`
      );
      err.statusCode = 400;
      throw err;
    }
    lineInputs.push({ product, quantity: item.quantity });
  }
  return lineInputs;
}

/**
 * POST /api/orders/preview
 * Live GST (CGST/SGST vs IGST) + slab price + 10/90 split preview
 */
router.post('/preview', validate(previewSchema), async (req, res, next) => {
  try {
    const settings = await StoreSettings.getSettings();
    const lineInputs = await loadAndValidateLineItems(req.body.items, false);
    const summary = calculateOrderTotals(
      lineInputs,
      req.body.buyerState,
      req.body.deliverySpeed,
      settings
    );
    res.json({ summary, sellerState: settings.state });
  } catch (err) {
    next(err);
  }
});

/**
 * POST /api/orders
 * Creates order & Razorpay 10% advance payment order.
 * No coupons or promo codes supported.
 */
router.post('/', protect, paymentLimiter, validate(createOrderSchema), async (req, res, next) => {
  try {
    const settings = await StoreSettings.getSettings();
    const lineInputs = await loadAndValidateLineItems(req.body.items, true);

    const calc = calculateOrderTotals(
      lineInputs,
      req.body.shippingAddress.state,
      req.body.deliverySpeed,
      settings
    );

    const seq = `${Date.now().toString().slice(-5)}${crypto.randomInt(10, 99)}`;
    const year = new Date().getFullYear();
    const orderNumber = `BS-${year}-${seq}`;
    const invoiceNumber = `${settings.invoicePrefix || 'BS/26/'}${seq}`;

    const rzpOrder = await createRazorpayOrder({
      amountInr: calc.advanceAmount,
      receipt: `${orderNumber}-ADV`,
      notes: { orderNumber, leg: 'ADVANCE_10_PERCENT', buyerId: String(req.user._id) },
    });

    const order = await Order.create({
      orderNumber,
      invoiceNumber,
      buyer: req.user._id,
      shippingAddress: req.body.shippingAddress,
      sellerSnapshot: {
        businessName: settings.businessName,
        gstin: settings.gstin,
        address: settings.address,
        state: settings.state,
        email: settings.supportEmail,
        phone: settings.supportPhone,
      },
      deliverySpeed: req.body.deliverySpeed,
      poNumber: req.body.poNumber,
      deliveryInstructions: req.body.deliveryInstructions,
      items: calc.items,
      gstType: calc.gstType,
      subtotal: calc.subtotal,
      totalCgst: calc.totalCgst,
      totalSgst: calc.totalSgst,
      totalIgst: calc.totalIgst,
      totalGst: calc.totalGst,
      deliveryFee: calc.deliveryFee,
      grandTotal: calc.grandTotal,
      advancePayment: {
        percent: calc.advancePercent,
        amount: calc.advanceAmount,
        status: 'PENDING',
        unlocked: true,
        razorpayOrderId: rzpOrder.id,
      },
      balancePayment: {
        percent: calc.balancePercent,
        amount: calc.balanceAmount,
        status: 'LOCKED',
        unlocked: false, // Unlocked by Admin after approving the order request
      },
      paymentStatus: 'UNPAID',
      status: 'AWAITING_ADVANCE',
      auditLog: [
        {
          action: 'ORDER_CREATED',
          actor: req.user.email,
          note: `Awaiting ${calc.advancePercent}% advance payment of ₹${calc.advanceAmount}`,
        },
      ],
    });

    res.status(201).json({
      order,
      razorpay: rzpOrder,
    });
  } catch (err) {
    next(err);
  }
});

/**
 * POST /api/orders/:id/verify-advance
 * Verifies 10% Razorpay advance -> submits order request to Admin.
 */
router.post(
  '/:id/verify-advance',
  protect,
  paymentLimiter,
  validate(verifyPaymentSchema),
  async (req, res, next) => {
    try {
      const order = await Order.findById(req.params.id);
      if (!order) return res.status(404).json({ error: 'Order not found.' });
      if (String(order.buyer) !== String(req.user._id)) {
        return res.status(403).json({ error: 'Forbidden.' });
      }
      if (order.advancePayment.status === 'PAID') {
        return res.json({ order, message: 'Advance already verified.' });
      }
      if (order.advancePayment.razorpayOrderId !== req.body.razorpayOrderId) {
        return res.status(400).json({ error: 'Razorpay order ID mismatch.' });
      }

      const valid = verifyPaymentSignature(req.body);
      if (!valid) {
        return res.status(400).json({ error: 'Invalid payment signature.' });
      }

      // Deduct stock atomically
      for (const item of order.items) {
        await Product.findByIdAndUpdate(item.product, {
          $inc: { stockQty: -item.quantity, soldCount: item.quantity },
        });
      }

      order.advancePayment.status = 'PAID';
      order.advancePayment.razorpayPaymentId = req.body.razorpayPaymentId;
      order.advancePayment.razorpaySignature = req.body.razorpaySignature;
      order.advancePayment.method = req.body.method;
      order.advancePayment.paidAt = new Date();
      order.paymentStatus = 'ADVANCE_PAID';
      order.status = 'PENDING_ADMIN_APPROVAL';
      order.auditLog.push({
        action: 'ADVANCE_PAID',
        actor: req.user.email,
        note: `10% advance (₹${order.advancePayment.amount}) verified. Request sent to Admin.`,
      });
      await order.save();

      notifyOrderEvent({ user: req.user, order, eventType: 'ADVANCE_PAID' });
      res.json({ order });
    } catch (err) {
      next(err);
    }
  }
);

/**
 * POST /api/orders/:id/create-balance-payment
 * Buyer initiates 90% Razorpay payment (payable before or after delivery once Admin unlocks it).
 */
router.post('/:id/create-balance-payment', protect, paymentLimiter, async (req, res, next) => {
  try {
    const order = await Order.findById(req.params.id);
    if (!order) return res.status(404).json({ error: 'Order not found.' });
    if (String(order.buyer) !== String(req.user._id)) {
      return res.status(403).json({ error: 'Forbidden.' });
    }
    if (!order.balancePayment.unlocked) {
      return res.status(400).json({
        error: '90% balance payment is locked until Admin approves your order request.',
      });
    }
    if (order.balancePayment.status === 'PAID') {
      return res.status(400).json({ error: '90% balance is already paid.' });
    }
    if (['CANCELLED', 'RETURNED'].includes(order.status)) {
      return res.status(400).json({ error: 'Cannot pay for a cancelled or returned order.' });
    }

    const rzpOrder = await createRazorpayOrder({
      amountInr: order.balancePayment.amount,
      receipt: `${order.orderNumber}-BAL`,
      notes: { orderNumber: order.orderNumber, leg: 'BALANCE_90_PERCENT', buyerId: String(req.user._id) },
    });

    order.balancePayment.razorpayOrderId = rzpOrder.id;
    order.balancePayment.status = 'PENDING';
    await order.save();

    res.json({ order, razorpay: rzpOrder });
  } catch (err) {
    next(err);
  }
});

/**
 * POST /api/orders/:id/verify-balance
 * Verifies 90% Razorpay balance payment -> marks order PAID_IN_FULL.
 */
router.post(
  '/:id/verify-balance',
  protect,
  paymentLimiter,
  validate(verifyPaymentSchema),
  async (req, res, next) => {
    try {
      const order = await Order.findById(req.params.id);
      if (!order) return res.status(404).json({ error: 'Order not found.' });
      if (String(order.buyer) !== String(req.user._id)) {
        return res.status(403).json({ error: 'Forbidden.' });
      }
      if (!order.balancePayment.unlocked) {
        return res.status(400).json({ error: '90% payment is not unlocked yet.' });
      }
      if (order.balancePayment.status === 'PAID') {
        return res.json({ order, message: 'Balance already verified.' });
      }
      if (order.balancePayment.razorpayOrderId !== req.body.razorpayOrderId) {
        return res.status(400).json({ error: 'Razorpay order ID mismatch.' });
      }

      const valid = verifyPaymentSignature(req.body);
      if (!valid) {
        return res.status(400).json({ error: 'Invalid payment signature.' });
      }

      order.balancePayment.status = 'PAID';
      order.balancePayment.razorpayPaymentId = req.body.razorpayPaymentId;
      order.balancePayment.razorpaySignature = req.body.razorpaySignature;
      order.balancePayment.method = req.body.method;
      order.balancePayment.paidAt = new Date();
      order.paymentStatus = 'PAID_IN_FULL';
      if (order.status === 'DELIVERED') {
        order.status = 'COMPLETED';
      }
      order.auditLog.push({
        action: 'BALANCE_PAID',
        actor: req.user.email,
        note: `90% balance (₹${order.balancePayment.amount}) verified. Order Paid in Full.`,
      });
      await order.save();

      notifyOrderEvent({ user: req.user, order, eventType: 'BALANCE_PAID' });
      res.json({ order });
    } catch (err) {
      next(err);
    }
  }
);

/**
 * POST /api/orders/webhook/razorpay
 * Production webhook verification endpoint
 */
router.post('/webhook/razorpay', async (req, res) => {
  const sig = req.headers['x-razorpay-signature'];
  const rawBody = req.rawBody || JSON.stringify(req.body);
  if (!verifyWebhookSignature(rawBody, sig)) {
    return res.status(400).json({ error: 'Invalid webhook signature' });
  }
  return res.json({ status: 'ok' });
});

/**
 * GET /api/orders/my
 */
router.get('/my', protect, async (req, res, next) => {
  try {
    const orders = await Order.find({
      buyer: req.user._id,
      status: { $ne: 'AWAITING_ADVANCE' },
    })
      .sort({ createdAt: -1 })
      .lean();
    res.json({ orders });
  } catch (err) {
    next(err);
  }
});

/**
 * GET /api/orders/:id
 */
router.get('/:id', protect, async (req, res, next) => {
  try {
    const order = await Order.findById(req.params.id).populate('buyer', 'businessName ownerName email phone gstin');
    if (!order) return res.status(404).json({ error: 'Order not found.' });
    if (String(order.buyer._id) !== String(req.user._id) && req.user.role !== 'admin') {
      return res.status(403).json({ error: 'Not authorized to view this order.' });
    }
    res.json({ order });
  } catch (err) {
    next(err);
  }
});

/**
 * GET /api/orders/:id/invoice-pdf
 * Streams downloadable B2B GST Tax Invoice PDF
 */
router.get('/:id/invoice-pdf', protect, async (req, res, next) => {
  try {
    const order = await Order.findById(req.params.id).lean();
    if (!order) return res.status(404).json({ error: 'Order not found.' });
    if (String(order.buyer) !== String(req.user._id) && req.user.role !== 'admin') {
      return res.status(403).json({ error: 'Not authorized to download this invoice.' });
    }
    return streamGstInvoicePdf(order, res);
  } catch (err) {
    next(err);
  }
});

/**
 * POST /api/orders/:id/cancel
 * Buyer requests cancellation (allowed before delivery)
 */
router.post('/:id/cancel', protect, validate(reasonSchema), async (req, res, next) => {
  try {
    const order = await Order.findById(req.params.id);
    if (!order) return res.status(404).json({ error: 'Order not found.' });
    if (String(order.buyer) !== String(req.user._id)) {
      return res.status(403).json({ error: 'Forbidden.' });
    }
    if (!['PENDING_ADMIN_APPROVAL', 'CONFIRMED'].includes(order.status)) {
      return res.status(400).json({
        error: 'Orders can only be cancelled before delivery. Use Return Request for delivered orders.',
      });
    }

    order.status = 'CANCEL_REQUESTED';
    order.cancelRequest = {
      reason: req.body.reason,
      requestedAt: new Date(),
      status: 'PENDING',
    };
    order.auditLog.push({
      action: 'CANCEL_REQUESTED',
      actor: req.user.email,
      note: req.body.reason,
    });
    await order.save();

    res.json({ order });
  } catch (err) {
    next(err);
  }
});

/**
 * POST /api/orders/:id/return
 * Buyer requests return on delivered/completed order
 */
router.post('/:id/return', protect, validate(reasonSchema), async (req, res, next) => {
  try {
    const order = await Order.findById(req.params.id);
    if (!order) return res.status(404).json({ error: 'Order not found.' });
    if (String(order.buyer) !== String(req.user._id)) {
      return res.status(403).json({ error: 'Forbidden.' });
    }
    if (!['DELIVERED', 'COMPLETED'].includes(order.status)) {
      return res.status(400).json({ error: 'Returns can only be requested on delivered or completed orders.' });
    }

    order.status = 'RETURN_REQUESTED';
    order.returnRequest = {
      reason: req.body.reason,
      requestedAt: new Date(),
      status: 'PENDING',
    };
    order.auditLog.push({
      action: 'RETURN_REQUESTED',
      actor: req.user.email,
      note: req.body.reason,
    });
    await order.save();

    res.json({ order });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
