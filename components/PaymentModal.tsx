'use client';

import { useState, useEffect } from 'react';
import Script from 'next/script';
import type { RazorpayPaymentResponse } from '@/declarations';

interface Props {
  onClose: () => void;
  onSuccess: () => void;
}

// Read from env — false by default until you add your Razorpay keys
const PAYMENT_ENABLED = process.env.NEXT_PUBLIC_PAYMENT_ENABLED === 'true';
const RAZORPAY_KEY = process.env.NEXT_PUBLIC_RAZORPAY_KEY_ID ?? '';

export default function PaymentModal({ onClose, onSuccess }: Props) {
  const [status, setStatus] = useState<'idle' | 'loading' | 'error'>('idle');
  const [errorMsg, setErrorMsg] = useState('');

  // Prevent body scroll while modal is open
  useEffect(() => {
    document.body.style.overflow = 'hidden';
    return () => { document.body.style.overflow = ''; };
  }, []);

  const handleRazorpay = async () => {
    setStatus('loading');
    setErrorMsg('');

    try {
      // 1. Create order on backend
      const res = await fetch('/api/payment/create-order', { method: 'POST' });
      if (!res.ok) throw new Error('Failed to create payment order');
      const order = await res.json();

      // 2. Open Razorpay checkout (UPI QR only — no cards/netbanking/wallets)
      const options = {
        key: RAZORPAY_KEY,
        amount: order.amount,
        currency: order.currency,
        name: 'PDF Editor',
        description: 'Download your edited PDF',
        order_id: order.id,
        handler: async (response: RazorpayPaymentResponse) => {
          // 3. Verify payment signature on backend
          const verifyRes = await fetch('/api/payment/verify', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(response),
          });
          const result = await verifyRes.json();
          if (result.success) {
            onSuccess();
          } else {
            setErrorMsg('Payment verification failed. Please try again.');
            setStatus('error');
          }
        },
        // ── UPI QR only — hide all other payment methods ──────────────────
        config: {
          display: {
            hide: [
              { method: 'card' },
              { method: 'netbanking' },
              { method: 'wallet' },
              { method: 'emi' },
              { method: 'paylater' },
            ],
            preferences: { show_default_blocks: false },
            blocks: {
              upi: { name: 'Pay via UPI QR', instruments: [{ method: 'upi', flows: ['qr'] }] },
            },
            sequence: ['block.upi'],
          },
        },
        theme: { color: '#2563eb' },
        modal: {
          ondismiss: () => setStatus('idle'),
        },
      };

      const rzp = new window.Razorpay(options);
      rzp.on('payment.failed', (resp: { error: { description: string } }) => {
        setErrorMsg(resp.error?.description ?? 'Payment failed. Please try again.');
        setStatus('error');
      });
      rzp.open();
      setStatus('idle');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Something went wrong');
      setStatus('error');
    }
  };

  return (
    <>
      {/* Load Razorpay checkout script only when payment is enabled */}
      {PAYMENT_ENABLED && (
        <Script src="https://checkout.razorpay.com/v1/checkout.js" strategy="lazyOnload" />
      )}

      {/* Backdrop */}
      <div
        className="fixed inset-0 bg-black/60 backdrop-blur-sm flex items-center justify-center z-50 p-4"
        onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
      >
        <div className="bg-white rounded-2xl shadow-2xl w-full max-w-sm overflow-hidden">
          {/* Header */}
          <div className="bg-gradient-to-r from-blue-600 to-indigo-600 px-6 py-5 text-white">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-xl font-bold">Download PDF</h2>
                <p className="text-blue-100 text-sm mt-0.5">Pay ₹10 to download your edited PDF</p>
              </div>
              <button
                onClick={onClose}
                className="w-8 h-8 rounded-full bg-white/20 hover:bg-white/30 flex items-center justify-center transition-colors"
              >
                <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                </svg>
              </button>
            </div>
          </div>

          {/* Body */}
          <div className="px-6 py-6">
            {/* Amount display */}
            <div className="flex items-center justify-center gap-3 mb-6 py-4 bg-gray-50 rounded-xl">
              <div className="text-center">
                <p className="text-4xl font-bold text-gray-800">₹10</p>
                <p className="text-sm text-gray-500 mt-1">One-time payment</p>
              </div>
            </div>

            {/* Error message */}
            {errorMsg && (
              <div className="mb-4 px-4 py-3 bg-red-50 border border-red-200 rounded-lg text-red-700 text-sm">
                {errorMsg}
              </div>
            )}

            {PAYMENT_ENABLED ? (
              /* ── Live payment mode ── */
              <div className="space-y-3">
                <button
                  onClick={handleRazorpay}
                  disabled={status === 'loading'}
                  className="w-full flex items-center justify-center gap-2 bg-blue-600 hover:bg-blue-700 disabled:bg-blue-400 text-white py-3 rounded-xl font-semibold transition-colors"
                >
                  {status === 'loading' ? (
                    <>
                      <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
                      Opening payment...
                    </>
                  ) : (
                    <>
                      {/* UPI icon */}
                      <svg className="w-5 h-5" viewBox="0 0 24 24" fill="currentColor">
                        <path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm-1 14H9V8h2v8zm4 0h-2V8h2v8z" />
                      </svg>
                      Pay ₹10 via UPI QR
                    </>
                  )}
                </button>
                <p className="text-center text-xs text-gray-400">
                  Scan QR with GPay, PhonePe, Paytm or any UPI app
                </p>
              </div>
            ) : (
              /* ── Dev mode (PAYMENT_ENABLED=false) ── */
              <div className="space-y-4">
                <div className="flex items-start gap-3 px-4 py-3 bg-amber-50 border border-amber-200 rounded-xl">
                  <span className="text-xl">🚧</span>
                  <div>
                    <p className="text-sm font-semibold text-amber-800">Dev Mode — Payment Disabled</p>
                    <p className="text-xs text-amber-700 mt-0.5">
                      Set <code className="bg-amber-100 px-1 rounded">PAYMENT_ENABLED=true</code> in <code className="bg-amber-100 px-1 rounded">.env.local</code> with your Razorpay keys to go live.
                    </p>
                  </div>
                </div>

                {/* Razorpay UPI layout preview */}
                <div className="border-2 border-dashed border-gray-200 rounded-xl p-4 text-center opacity-60">
                  <div className="w-24 h-24 bg-gray-100 rounded-lg mx-auto flex items-center justify-center mb-2">
                    <svg className="w-10 h-10 text-gray-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M12 4v1m6 11h2m-6 0h-2v4m0-11v3m0 0h.01M12 12h4.01M16 20h4M4 12h4m12 0h.01M5 8H2a2 2 0 00-2 2v10a2 2 0 002 2h3m9-18H9a2 2 0 00-2 2v3" />
                    </svg>
                  </div>
                  <p className="text-xs text-gray-400">UPI QR Code will appear here</p>
                  <p className="text-xs text-gray-400 mt-1">Supports GPay · PhonePe · Paytm · Any UPI</p>
                </div>

                <button
                  onClick={onSuccess}
                  className="w-full flex items-center justify-center gap-2 bg-green-600 hover:bg-green-700 text-white py-3 rounded-xl font-semibold transition-colors"
                >
                  <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" />
                  </svg>
                  Download Free (Dev Mode)
                </button>
              </div>
            )}
          </div>

          {/* Footer */}
          <div className="px-6 pb-5 flex items-center justify-center gap-2 text-xs text-gray-400">
            <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z" />
            </svg>
            Secured by Razorpay · No card details needed
          </div>
        </div>
      </div>
    </>
  );
}
