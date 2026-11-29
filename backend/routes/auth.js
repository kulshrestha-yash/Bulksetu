const express = require('express');
const { z } = require('zod');
const User = require('../models/User');
const { signToken, setAuthCookie, protect } = require('../middleware/auth');
const { authLimiter } = require('../middleware/security');
const validate = require('../middleware/validate');

const router = express.Router();

const registerSchema = z.object({
  businessName: z.string().min(2).max(150),
  ownerName: z.string().min(2).max(100),
  email: z.string().email().max(150),
  phone: z.string().min(10).max(20),
  gstin: z
    .string()
    .max(15)
    .optional()
    .default('')
    .refine(
      (v) => !v || /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/i.test(v),
      'Invalid 15-character Indian GSTIN format'
    ),
  buyerType: z
    .enum(['Retailer / Kirana', 'Wholesaler', 'Distributor', 'HoReCa', 'Institution'])
    .optional()
    .default('Retailer / Kirana'),
  password: z
    .string()
    .min(8, 'Password must be at least 8 characters')
    .max(100)
    .regex(/[A-Z]/, 'Password must include an uppercase letter')
    .regex(/[0-9]/, 'Password must include a number'),
});

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

const addressSchema = z.object({
  label: z.string().min(1).max(60).optional().default('Business'),
  businessName: z.string().min(2).max(150),
  contactName: z.string().min(2).max(100),
  phone: z.string().min(10).max(20),
  line1: z.string().min(4).max(250),
  landmark: z.string().max(120).optional().default(''),
  city: z.string().min(2).max(80),
  state: z.string().min(2).max(80),
  pincode: z.string().regex(/^[1-9][0-9]{5}$/, 'Invalid 6-digit Indian pincode'),
  gstin: z.string().max(15).optional().default(''),
  isDefault: z.boolean().optional().default(false),
});

router.post('/register', authLimiter, validate(registerSchema), async (req, res, next) => {
  try {
    const existing = await User.findOne({ email: req.body.email.toLowerCase() });
    if (existing) {
      return res.status(409).json({ error: 'An account with this email already exists.' });
    }
    const user = await User.create({
      ...req.body,
      role: 'buyer', // Never allow privilege escalation on register
    });

    const token = signToken(user);
    setAuthCookie(res, token);

    return res.status(201).json({
      user: {
        id: user._id,
        businessName: user.businessName,
        ownerName: user.ownerName,
        email: user.email,
        phone: user.phone,
        gstin: user.gstin,
        buyerType: user.buyerType,
        role: user.role,
        addresses: user.addresses,
      },
    });
  } catch (err) {
    next(err);
  }
});

router.post('/login', authLimiter, validate(loginSchema), async (req, res, next) => {
  try {
    const user = await User.findOne({ email: req.body.email.toLowerCase() }).select('+password');
    if (!user || !user.isActive) {
      return res.status(401).json({ error: 'Invalid email or password.' });
    }

    if (user.isLocked()) {
      return res.status(423).json({
        error: 'Account temporarily locked due to multiple failed login attempts. Try again in 15 minutes.',
      });
    }

    const match = await user.comparePassword(req.body.password);
    if (!match) {
      user.failedLoginAttempts = (user.failedLoginAttempts || 0) + 1;
      if (user.failedLoginAttempts >= 5) {
        user.lockUntil = new Date(Date.now() + 15 * 60 * 1000);
        user.failedLoginAttempts = 0;
      }
      await user.save();
      return res.status(401).json({ error: 'Invalid email or password.' });
    }

    user.failedLoginAttempts = 0;
    user.lockUntil = null;
    await user.save();

    const token = signToken(user);
    setAuthCookie(res, token);

    return res.json({
      user: {
        id: user._id,
        businessName: user.businessName,
        ownerName: user.ownerName,
        email: user.email,
        phone: user.phone,
        gstin: user.gstin,
        buyerType: user.buyerType,
        role: user.role,
        addresses: user.addresses,
      },
    });
  } catch (err) {
    next(err);
  }
});

router.post('/logout', (_req, res) => {
  res.clearCookie('bs_token', { path: '/' });
  return res.json({ message: 'Logged out successfully.' });
});

router.get('/me', protect, (req, res) => {
  res.json({ user: req.user });
});

router.post('/addresses', protect, validate(addressSchema), async (req, res, next) => {
  try {
    const user = await User.findById(req.user._id);
    if (req.body.isDefault) {
      user.addresses.forEach((a) => {
        a.isDefault = false;
      });
    }
    user.addresses.push(req.body);
    await user.save();
    res.status(201).json({ addresses: user.addresses });
  } catch (err) {
    next(err);
  }
});

router.delete('/addresses/:addrId', protect, async (req, res, next) => {
  try {
    const user = await User.findById(req.user._id);
    user.addresses = user.addresses.filter((a) => String(a._id) !== req.params.addrId);
    await user.save();
    res.json({ addresses: user.addresses });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
