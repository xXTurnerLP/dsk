import { Router } from 'express';
import { pool } from '../db.js';
import { requireAuth } from '../middleware.js';
import { stripe } from '../stripe.js';
import { finalizePayment, expirePayment } from '../services/payments.js';

const router = Router();
router.use(requireAuth);

const RECHARGE_MIN_CENTS = 100;       // €1
const RECHARGE_MAX_CENTS = 500_00;    // €500 — soft cap to avoid runaway test card amounts


// -- Active session ----------------------------------------------------------

router.get('/active-session', async (req, res) => {
    const r = await pool.query(`
        SELECT s.id, s.parking_id, s.entered_at,
               p.name AS parking_name,
               p.price_per_hour_cents
        FROM parking_sessions s
        JOIN parkings p ON p.id = s.parking_id
        WHERE s.user_id = $1 AND s.exited_at IS NULL
        LIMIT 1
    `, [req.user.id]);

    if (r.rowCount === 0) {
        return res.json({ session: null });
    }
    const row = r.rows[0];
    res.json({
        session: {
            id: Number(row.id),
            parking_id: Number(row.parking_id),
            parking_name: row.parking_name,
            entered_at: row.entered_at,
            price_per_hour_cents: row.price_per_hour_cents,
        },
    });
});


// -- Recharge: create Stripe Checkout Session --------------------------------

router.post('/recharge', async (req, res) => {
    if (!stripe) {
        return res.status(503).json({ error: 'stripe not configured' });
    }

    const { amount_cents } = req.body || {};
    if (!Number.isInteger(amount_cents)
        || amount_cents < RECHARGE_MIN_CENTS
        || amount_cents > RECHARGE_MAX_CENTS) {
        return res.status(400).json({
            error: `amount_cents must be an integer between ${RECHARGE_MIN_CENTS} and ${RECHARGE_MAX_CENTS}`,
        });
    }

    const frontendUrl = process.env.FRONTEND_URL || 'http://localhost:5173';

    let session;
    try {
        session = await stripe.checkout.sessions.create({
            mode: 'payment',
            payment_method_types: ['card'],
            line_items: [{
                price_data: {
                    currency: 'eur',
                    product_data: { name: 'Parking credit recharge' },
                    unit_amount: amount_cents,
                },
                quantity: 1,
            }],
            success_url: `${frontendUrl}/recharge/success?session_id={CHECKOUT_SESSION_ID}`,
            cancel_url: `${frontendUrl}/recharge/cancel`,
            client_reference_id: String(req.user.id),
            metadata: { user_id: String(req.user.id) },
        });
    } catch (err) {
        console.error('[stripe] checkout.create failed:', err.message);
        return res.status(502).json({ error: `stripe: ${err.message}` });
    }

    await pool.query(`
        INSERT INTO payments (user_id, stripe_session_id, amount_cents, status)
        VALUES ($1, $2, $3, 'pending')
    `, [req.user.id, session.id, amount_cents]);

    res.json({ checkout_url: session.url, stripe_session_id: session.id });
});


// -- Polling fallback for the success page -----------------------------------
// The /recharge/success page polls this endpoint until it sees a terminal
// status. If our row is still 'pending', we ask Stripe directly: this
// covers local-dev (no public webhook URL) and acts as belt-and-braces
// in prod if a webhook is delayed or dropped.

router.get('/payments/by-session/:stripeSessionId', async (req, res) => {
    const sessionId = req.params.stripeSessionId;

    const local = await pool.query(`
        SELECT id, user_id, amount_cents, status, created_at, completed_at
        FROM payments WHERE stripe_session_id = $1
    `, [sessionId]);
    if (local.rowCount === 0) return res.status(404).json({ error: 'payment not found' });
    if (Number(local.rows[0].user_id) !== req.user.id) {
        return res.status(403).json({ error: 'not yours' });
    }

    if (local.rows[0].status === 'pending' && stripe) {
        try {
            const stripeSession = await stripe.checkout.sessions.retrieve(sessionId);
            if (stripeSession.payment_status === 'paid' || stripeSession.status === 'complete') {
                await finalizePayment(sessionId);
            } else if (stripeSession.status === 'expired') {
                await expirePayment(sessionId);
            }
        } catch (err) {
            console.warn('[stripe] poll retrieve failed:', err.message);
        }
    }

    const final = await pool.query(`
        SELECT id, stripe_session_id, amount_cents, status, created_at, completed_at
        FROM payments WHERE stripe_session_id = $1
    `, [sessionId]);
    const p = final.rows[0];
    res.json({
        id: Number(p.id),
        stripe_session_id: p.stripe_session_id,
        amount_cents: Number(p.amount_cents),
        status: p.status,
        created_at: p.created_at,
        completed_at: p.completed_at,
    });
});


// -- Transaction history -----------------------------------------------------

router.get('/transactions', async (req, res) => {
    const r = await pool.query(`
        SELECT t.id, t.delta_cents, t.reason, t.parking_session_id, t.payment_id,
               t.balance_after_cents, t.created_at,
               p.name AS parking_name,
               s.entered_at AS session_entered_at,
               s.exited_at  AS session_exited_at
        FROM credit_transactions t
        LEFT JOIN parking_sessions s ON s.id = t.parking_session_id
        LEFT JOIN parkings p ON p.id = s.parking_id
        WHERE t.user_id = $1
        ORDER BY t.created_at DESC
        LIMIT 50
    `, [req.user.id]);

    res.json(r.rows.map((row) => ({
        id: Number(row.id),
        delta_cents: Number(row.delta_cents),
        reason: row.reason,
        balance_after_cents: Number(row.balance_after_cents),
        created_at: row.created_at,
        parking_session_id: row.parking_session_id ? Number(row.parking_session_id) : null,
        payment_id: row.payment_id ? Number(row.payment_id) : null,
        parking_name: row.parking_name,
        session_entered_at: row.session_entered_at,
        session_exited_at: row.session_exited_at,
    })));
});


// -- Recent sessions list ----------------------------------------------------

router.get('/sessions', async (req, res) => {
    const limit = Math.min(50, Math.max(1, parseInt(req.query.limit, 10) || 10));
    const r = await pool.query(`
        SELECT s.id, s.parking_id, s.entered_at, s.exited_at, s.paid_amount_cents,
               p.name AS parking_name
        FROM parking_sessions s
        JOIN parkings p ON p.id = s.parking_id
        WHERE s.user_id = $1
        ORDER BY s.entered_at DESC
        LIMIT $2
    `, [req.user.id, limit]);

    res.json(r.rows.map((row) => ({
        id: Number(row.id),
        parking_id: Number(row.parking_id),
        parking_name: row.parking_name,
        entered_at: row.entered_at,
        exited_at: row.exited_at,
        paid_amount_cents: Number(row.paid_amount_cents),
    })));
});


// -- Aggregate stats for the user dashboard ----------------------------------
// One round trip, four queries, all scoped to req.user.id. Visit-distribution
// (hour buckets, daily counts) is computed in SQL so the frontend just renders.

router.get('/stats', async (req, res) => {
    const userId = req.user.id;

    const totalsR = await pool.query(`
        SELECT
            COUNT(*)::int AS completed_session_count,
            COALESCE(SUM(EXTRACT(EPOCH FROM (exited_at - entered_at)))::bigint, 0) AS total_seconds_parked,
            COALESCE(SUM(paid_amount_cents)::bigint, 0) AS total_spent_cents,
            COALESCE(MAX(EXTRACT(EPOCH FROM (exited_at - entered_at)))::bigint, 0) AS longest_session_seconds,
            COALESCE(ROUND(AVG(EXTRACT(EPOCH FROM (exited_at - entered_at))))::bigint, 0) AS average_session_seconds
        FROM parking_sessions
        WHERE user_id = $1 AND exited_at IS NOT NULL
    `, [userId]);
    const t = totalsR.rows[0];

    const mostUsedR = await pool.query(`
        SELECT p.id, p.name, COUNT(*)::int AS visits
        FROM parking_sessions s
        JOIN parkings p ON p.id = s.parking_id
        WHERE s.user_id = $1
        GROUP BY p.id, p.name
        ORDER BY visits DESC
        LIMIT 1
    `, [userId]);
    const mostUsed = mostUsedR.rowCount > 0 ? {
        id: Number(mostUsedR.rows[0].id),
        name: mostUsedR.rows[0].name,
        visits: mostUsedR.rows[0].visits,
    } : null;

    // Hour-of-day distribution. We use the database server's timezone here;
    // for a demo where users and the server are in the same TZ this is fine,
    // and a future iteration could let the client pass its TZ as a param.
    const hourR = await pool.query(`
        SELECT EXTRACT(HOUR FROM entered_at)::int AS hour, COUNT(*)::int AS n
        FROM parking_sessions
        WHERE user_id = $1
        GROUP BY hour
    `, [userId]);
    const hourDistribution = Array.from({ length: 24 }, () => 0);
    for (const row of hourR.rows) {
        hourDistribution[row.hour] = row.n;
    }

    // Sessions-per-day for the last 30 days. Returned as a YYYY-MM-DD ->
    // count map — frontend builds the calendar axis itself.
    const dailyR = await pool.query(`
        SELECT TO_CHAR(DATE(entered_at), 'YYYY-MM-DD') AS day, COUNT(*)::int AS n
        FROM parking_sessions
        WHERE user_id = $1 AND entered_at >= now() - INTERVAL '30 days'
        GROUP BY day
        ORDER BY day
    `, [userId]);
    const sessionsPerDay = {};
    for (const row of dailyR.rows) {
        sessionsPerDay[row.day] = row.n;
    }

    res.json({
        completed_session_count: t.completed_session_count,
        total_seconds_parked: Number(t.total_seconds_parked),
        total_spent_cents: Number(t.total_spent_cents),
        longest_session_seconds: Number(t.longest_session_seconds),
        average_session_seconds: Number(t.average_session_seconds),
        most_used_parking: mostUsed,
        hour_distribution: hourDistribution,
        sessions_per_day: sessionsPerDay,
    });
});

export default router;
