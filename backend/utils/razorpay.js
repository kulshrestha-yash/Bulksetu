const crypto = require('crypto');
const Razorpay = require('razorpay');

const isPlaceholder = (val) => !val || val.includes('PLACEHOLDER');

const isMockMode = () =>
  process.env.RAZORPAY_MOCK_MODE === 'true' ||
  isPlaceholder(process.env.RAZORPAY_KEY_ID) ||
  isPlaceholder(process.env.RAZORPAY_KEY_SECRET);

let razorpayInstance = null;
function getRazorpay() {
  if (isMockMode()) return null;
  if (!razorpayInstance) {
    razorpayInstance = new Razorpay({
      key_id: process.env.RAZORPAY_KEY_ID,
      key_secret: process.env.RAZORPAY_KEY_SECRET,
    });
  }
  return razorpayInstance;
}

/**
 * Create a Razorpay order for either the 10% advance or 90% balance leg.
 * Amount in INR is converted to paise (integer).
 */
async function createRazorpayOrder({ amountInr, receipt, notes = {} }) {
  const amountPaise = Math.round(Number(amountInr) * 100);
  if (!Number.isSafeInteger(amountPaise) || amountPaise < 100) {
    const err = new Error('Payment amount must be at least ₹1.00.');
    err.statusCode = 400;
    throw err;
  }

  if (isMockMode()) {
    return {
      id: `order_mock_${crypto.randomBytes(8).toString('hex')}`,
      amount: amountPaise,
      currency: 'INR',
      receipt,
      mockMode: true,
      keyId: process.env.RAZORPAY_KEY_ID || '',
    };
  }

  const rzp = getRazorpay();
  let order;
  try {
    order = await rzp.orders.create({
      amount: amountPaise,
      currency: 'INR',
      receipt,
      notes,
    });
  } catch (err) {
    err.statusCode = err.statusCode === 401 ? 401 : 500;
    throw err;
  }

  return {
    id: order.id,
    amount: order.amount,
    currency: order.currency,
    receipt: order.receipt,
    mockMode: false,
    keyId: process.env.RAZORPAY_KEY_ID,
  };
}

/**
 * Timing-safe HMAC-SHA256 verification of Razorpay checkout payment signature.
 */
function verifyPaymentSignature({ razorpayOrderId, razorpayPaymentId, razorpaySignature }) {
  if (isMockMode() && razorpayOrderId.startsWith('order_mock_')) {
    return Boolean(razorpayPaymentId && razorpaySignature === 'mock_verified_signature');
  }

  const secret = process.env.RAZORPAY_KEY_SECRET || '';
  const expected = crypto
    .createHmac('sha256', secret)
    .update(`${razorpayOrderId}|${razorpayPaymentId}`)
    .digest('hex');

  const expectedBuf = Buffer.from(expected, 'utf8');
  const receivedBuf = Buffer.from(String(razorpaySignature || ''), 'utf8');
  if (expectedBuf.length !== receivedBuf.length) return false;
  return crypto.timingSafeEqual(expectedBuf, receivedBuf);
}

/**
 * Timing-safe verification of Razorpay webhook signature.
 */
function verifyWebhookSignature(rawBody, signature) {
  const secret = process.env.RAZORPAY_WEBHOOK_SECRET || '';
  if (isPlaceholder(secret)) return false;

  const expected = crypto.createHmac('sha256', secret).update(rawBody).digest('hex');
  const expectedBuf = Buffer.from(expected, 'utf8');
  const receivedBuf = Buffer.from(String(signature || ''), 'utf8');
  if (expectedBuf.length !== receivedBuf.length) return false;
  return crypto.timingSafeEqual(expectedBuf, receivedBuf);
}

/**
 * Process refund via Razorpay Payments API (or mock refund in placeholder mode).
 */
async function createRazorpayRefund({ paymentId, amountInr, notes = {} }) {
  const amountPaise = Math.round(Number(amountInr) * 100);

  if (isMockMode() || !paymentId || paymentId.startsWith('pay_mock_')) {
    return {
      id: `rfnd_mock_${crypto.randomBytes(6).toString('hex')}`,
      status: 'processed',
      amount: amountPaise,
      mockMode: true,
    };
  }

  const rzp = getRazorpay();
  return rzp.payments.refund(paymentId, {
    amount: amountPaise,
    speed: 'normal',
    notes,
  });
}

module.exports = {
  isMockMode,
  createRazorpayOrder,
  verifyPaymentSignature,
  verifyWebhookSignature,
  createRazorpayRefund,
};
