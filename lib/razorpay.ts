/**
 * Razorpay utilities
 *
 * These functions are scaffolded and ready to use.
 * Enable by setting PAYMENT_ENABLED=true and filling in your keys in .env.local
 *
 * Get keys from: https://dashboard.razorpay.com → Settings → API Keys
 */

// ── UPI-only Razorpay checkout config ─────────────────────────────────────────
// Hides all payment methods except UPI QR code
export const RAZORPAY_CHECKOUT_CONFIG = {
  currency: 'INR',
  amount: 1000, // ₹10 in paise
  name: 'PDF Editor',
  description: 'Download your edited PDF',
  // Only show UPI QR — no cards, netbanking, or wallets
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
        upi: {
          name: 'Pay via UPI QR',
          instruments: [{ method: 'upi', flows: ['qr'] }],
        },
      },
      sequence: ['block.upi'],
    },
  },
  theme: { color: '#2563eb' },
};

// ── Steps to go live ──────────────────────────────────────────────────────────
//
// 1. Sign up at https://razorpay.com and complete KYC
// 2. Go to Dashboard → Settings → API Keys → Generate Key
// 3. Copy Key ID and Key Secret into .env.local:
//      RAZORPAY_KEY_ID=rzp_live_...
//      RAZORPAY_KEY_SECRET=...
//      NEXT_PUBLIC_RAZORPAY_KEY_ID=rzp_live_...
// 4. Set PAYMENT_ENABLED=true and NEXT_PUBLIC_PAYMENT_ENABLED=true
// 5. (Optional) Set up a Razorpay Webhook → point to /api/payment/verify
//      and copy the Webhook Secret into RAZORPAY_WEBHOOK_SECRET
// 6. Restart dev server: npm run dev
