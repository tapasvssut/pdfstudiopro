import { NextResponse } from 'next/server';

const PAYMENT_ENABLED = process.env.PAYMENT_ENABLED === 'true';

export async function POST() {
  // ── Guard: only run when payment is enabled ────────────────────────────────
  if (!PAYMENT_ENABLED) {
    return NextResponse.json(
      { error: 'Payment is disabled. Set PAYMENT_ENABLED=true in .env.local to enable.' },
      { status: 503 }
    );
  }

  const keyId = process.env.RAZORPAY_KEY_ID;
  const keySecret = process.env.RAZORPAY_KEY_SECRET;

  if (!keyId || !keySecret) {
    return NextResponse.json(
      { error: 'Razorpay keys not configured.' },
      { status: 500 }
    );
  }

  try {
    // Dynamically import to avoid loading on client bundle
    const Razorpay = (await import('razorpay')).default;
    const instance = new Razorpay({ key_id: keyId, key_secret: keySecret });

    const order = await instance.orders.create({
      amount: 1000,        // ₹10 in paise (100 paise = ₹1)
      currency: 'INR',
      payment_capture: true,
    });

    return NextResponse.json(order);
  } catch (err) {
    console.error('[create-order]', err);
    return NextResponse.json({ error: 'Failed to create order' }, { status: 500 });
  }
}
