import { NextRequest, NextResponse } from 'next/server';
import crypto from 'crypto';

const PAYMENT_ENABLED = process.env.PAYMENT_ENABLED === 'true';

export async function POST(req: NextRequest) {
  // ── Guard ──────────────────────────────────────────────────────────────────
  if (!PAYMENT_ENABLED) {
    return NextResponse.json(
      { success: false, error: 'Payment is disabled.' },
      { status: 503 }
    );
  }

  const keySecret = process.env.RAZORPAY_KEY_SECRET;
  if (!keySecret) {
    return NextResponse.json({ success: false, error: 'Server misconfigured.' }, { status: 500 });
  }

  let body: { razorpay_order_id: string; razorpay_payment_id: string; razorpay_signature: string };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ success: false, error: 'Invalid request body.' }, { status: 400 });
  }

  const { razorpay_order_id, razorpay_payment_id, razorpay_signature } = body;

  if (!razorpay_order_id || !razorpay_payment_id || !razorpay_signature) {
    return NextResponse.json({ success: false, error: 'Missing payment fields.' }, { status: 400 });
  }

  // ── Verify HMAC-SHA256 signature ───────────────────────────────────────────
  // Razorpay signs the payload as: orderId|paymentId
  const payload = `${razorpay_order_id}|${razorpay_payment_id}`;
  const expected = crypto
    .createHmac('sha256', keySecret)
    .update(payload)
    .digest('hex');

  const isValid = crypto.timingSafeEqual(
    Buffer.from(expected, 'hex'),
    Buffer.from(razorpay_signature, 'hex')
  );

  if (!isValid) {
    console.warn('[verify] Signature mismatch for order:', razorpay_order_id);
    return NextResponse.json({ success: false, error: 'Payment signature invalid.' }, { status: 400 });
  }

  return NextResponse.json({ success: true });
}
