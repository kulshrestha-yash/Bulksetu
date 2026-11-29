import React, { useState } from 'react';

/**
 * Handles both live Razorpay Checkout (when real RAZORPAY_KEY_ID is set)
 * and a safe placeholder gateway modal (when RAZORPAY_MOCK_MODE=true during local setup).
 */
export default function RazorpayModal({
  open,
  title,
  subtitle,
  amountInr,
  orderTotalInr,
  razorpayData,
  buyer,
  onSuccess,
  onFailure,
  onClose,
}) {
  const [selectedMethod, setSelectedMethod] = useState('UPI');
  const [processing, setProcessing] = useState(false);

  if (!open || !razorpayData) return null;

  const launchLiveRazorpay = () => {
    if (!window.Razorpay) {
      onFailure?.('Razorpay Checkout SDK failed to load. Check your internet connection.');
      onClose();
      return;
    }
    const options = {
      key: import.meta.env.VITE_RAZORPAY_KEY_ID || razorpayData.keyId,
      amount: razorpayData.amount,
      currency: razorpayData.currency || 'INR',
      name: 'BulkSetu B2B Marketplace',
      description: title,
      order_id: razorpayData.id,
      prefill: {
        name: buyer?.ownerName || '',
        email: buyer?.email || '',
        contact: buyer?.phone || '',
      },
      theme: { color: '#1E4C9A' },
      handler: (response) => {
        onSuccess({
          razorpayOrderId: response.razorpay_order_id,
          razorpayPaymentId: response.razorpay_payment_id,
          razorpaySignature: response.razorpay_signature,
          method: 'Razorpay',
        });
      },
    };
    const rzp = new window.Razorpay(options);
    rzp.on('payment.failed', (response) => {
      onFailure?.(response.error?.description || 'Razorpay could not process the payment. Please try again.');
      onClose();
    });
    rzp.on('modal.ondismiss', onClose);
    setProcessing(true);
    rzp.open();
  };

  const handlePay = async () => {
    if (!razorpayData.mockMode) {
      launchLiveRazorpay();
      return;
    }
    setProcessing(true);
    setTimeout(() => {
      onSuccess({
        razorpayOrderId: razorpayData.id,
        razorpayPaymentId: `pay_mock_${Date.now()}`,
        razorpaySignature: 'mock_verified_signature',
        method: selectedMethod,
      });
      setProcessing(false);
    }, 500);
  };

  return (
    <div className="modal-backdrop">
      <div className="modal-box">
        <div
          className="between"
          style={{ padding: '14px 18px', background: '#F4F6FA', borderBottom: '1px solid var(--line)' }}
        >
          <div className="flex">
            <span className="logo-mark" style={{ width: 26, height: 26, fontSize: 13 }}>
              B
            </span>
            <b className="dk">BulkSetu Secure Pay · Razorpay</b>
            {razorpayData.mockMode && <span className="chip chip-org">PLACEHOLDER MODE</span>}
          </div>
          <button type="button" className="btn btn-sm" onClick={onClose} disabled={processing}>
            ✕
          </button>
        </div>

        <div style={{ padding: 18 }}>
          <div className="mut" style={{ fontSize: 12, marginBottom: 10 }}>
            {subtitle}
          </div>

          <div className="split-now mb-2">
            <div style={{ fontSize: 10.5, fontWeight: 800, color: 'var(--org-d)', letterSpacing: 1 }}>
              {title.toUpperCase()}
            </div>
            <div style={{ fontSize: 26, fontWeight: 900, color: 'var(--dark)', margin: '2px 0' }}>
              ₹{Number(amountInr).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
            </div>
            <div className="mut" style={{ fontSize: 11.5 }}>
              Order total incl. GST: ₹{Number(orderTotalInr).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
            </div>
          </div>

          {razorpayData.mockMode && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginBottom: 14 }}>
              {['UPI', 'Credit / Debit Card', 'Netbanking', 'Wallet'].map((m) => (
                <label
                  key={m}
                  onClick={() => setSelectedMethod(m)}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 10,
                    padding: '10px 12px',
                    borderRadius: 6,
                    cursor: 'pointer',
                    border: selectedMethod === m ? '2px solid var(--org)' : '1px solid var(--line-d)',
                    background: selectedMethod === m ? '#FFFDF9' : '#fff',
                  }}
                >
                  <input type="radio" checked={selectedMethod === m} onChange={() => setSelectedMethod(m)} />
                  <b className="dk">{m}</b>
                  {m === 'UPI' && <span className="chip chip-navy">Recommended</span>}
                </label>
              ))}
            </div>
          )}

          <button
            type="button"
            className="btn btn-org btn-block"
            disabled={processing}
            onClick={handlePay}
          >
            {processing
              ? 'Verifying Payment...'
              : `Pay ₹${Number(amountInr).toLocaleString('en-IN', { minimumFractionDigits: 2 })}`}
          </button>

          <p className="mut mt-1" style={{ fontSize: 11, textAlign: 'center' }}>
            {razorpayData.mockMode
              ? 'Placeholder mode active. Add real RAZORPAY_KEY_ID & RAZORPAY_KEY_SECRET in backend/.env and set RAZORPAY_MOCK_MODE=false for live payments.'
              : 'Secured by Razorpay PCI-DSS Gateway · 256-bit SSL · No auto-debit.'}
          </p>
        </div>
      </div>
    </div>
  );
}
