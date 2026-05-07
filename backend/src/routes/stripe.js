import { stripe, STRIPE_WEBHOOK_SECRET } from '../stripe.js';
import { finalizePayment, expirePayment, failPayment } from '../services/payments.js';

// Stripe webhook handler. Mounted directly with express.raw() in index.js
// because signature verification needs the byte-exact request body — any
// JSON middleware would parse and stringify it, breaking the HMAC.
//
// Idempotency is handled by finalizePayment: replays of the same event
// are no-ops once the payment is already in a terminal state.
export async function stripeWebhookHandler(req, res) {
    if (!stripe) {
        return res.status(503).json({ error: 'stripe not configured' });
    }
    if (!STRIPE_WEBHOOK_SECRET) {
        // Without a webhook secret we can't verify signatures and shouldn't
        // trust the payload. Production deploys MUST set this.
        return res.status(503).json({ error: 'stripe webhook secret not configured' });
    }

    const sig = req.headers['stripe-signature'];
    let event;
    try {
        event = stripe.webhooks.constructEvent(req.body, sig, STRIPE_WEBHOOK_SECRET);
    } catch (err) {
        console.warn('[stripe] webhook signature verification failed:', err.message);
        return res.status(400).json({ error: 'invalid signature' });
    }

    try {
        switch (event.type) {
            case 'checkout.session.completed':
            case 'checkout.session.async_payment_succeeded':
                await finalizePayment(event.data.object.id);
                break;
            case 'checkout.session.expired':
                await expirePayment(event.data.object.id);
                break;
            case 'checkout.session.async_payment_failed':
                await failPayment(event.data.object.id);
                break;
            default:
                // Stripe ships many event types; we only care about a few.
                // Acknowledge unknown ones so Stripe stops retrying them.
                console.log(`[stripe] unhandled event: ${event.type}`);
        }
        res.json({ received: true });
    } catch (err) {
        console.error('[stripe] webhook handler error:', err);
        res.status(500).json({ error: 'handler error' });
    }
}
