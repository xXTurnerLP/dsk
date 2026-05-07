import Stripe from 'stripe';

// `stripe` is null when no key is configured — endpoints check this and
// 503 cleanly so the rest of the app doesn't get a hard import-time crash.
const key = process.env.STRIPE_SECRET_KEY;
if (!key) {
    console.warn('[stripe] STRIPE_SECRET_KEY not set — recharge endpoints will 503');
}

export const stripe = key ? new Stripe(key) : null;
export const STRIPE_WEBHOOK_SECRET = process.env.STRIPE_WEBHOOK_SECRET;
