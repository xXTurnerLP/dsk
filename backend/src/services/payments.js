import { pool } from '../db.js';
import { sendToUser } from '../ws/clientServer.js';
import { WS_EVENT } from '../../../shared/wsEvents.js';

// =============================================================================
// Payment finalization — idempotent and called from two places at once
// -----------------------------------------------------------------------------
// The Stripe webhook fires the moment the customer's card clears. Our
// /recharge/success page also polls Stripe directly when the user lands
// back on the site, in case the webhook hasn't arrived yet (or never
// will, e.g. local dev without a public webhook URL).
//
// Both callers race to finalize the same `payments` row. The conditional
// UPDATE below ensures only one of them succeeds at flipping the status,
// so we never double-credit the user.
// =============================================================================

export async function finalizePayment(stripeSessionId) {
    const client = await pool.connect();
    try {
        await client.query('BEGIN');

        const claim = await client.query(`
            UPDATE payments
            SET status = 'completed', completed_at = now()
            WHERE stripe_session_id = $1 AND status = 'pending'
            RETURNING id, user_id, amount_cents
        `, [stripeSessionId]);

        if (claim.rowCount === 0) {
            // Already in a terminal state (or absent). Read whatever's there
            // and return it so the caller can render a final status.
            await client.query('ROLLBACK');
            const existing = await pool.query(
                `SELECT id, user_id, amount_cents, status, completed_at
                 FROM payments WHERE stripe_session_id = $1`,
                [stripeSessionId]
            );
            if (existing.rowCount === 0) return null;
            const row = existing.rows[0];
            return {
                id: Number(row.id),
                user_id: Number(row.user_id),
                amount_cents: Number(row.amount_cents),
                status: row.status,
                completed_at: row.completed_at,
                changed: false,
            };
        }

        const claimed = claim.rows[0];
        const paymentId = Number(claimed.id);
        const userId = Number(claimed.user_id);
        const amountCents = Number(claimed.amount_cents);

        const balR = await client.query(`
            UPDATE users
            SET credit_balance_cents = credit_balance_cents + $1
            WHERE id = $2
            RETURNING credit_balance_cents
        `, [amountCents, userId]);
        const newBalance = Number(balR.rows[0].credit_balance_cents);

        await client.query(`
            INSERT INTO credit_transactions
                (user_id, delta_cents, reason, payment_id, balance_after_cents)
            VALUES ($1, $2, 'recharge', $3, $4)
        `, [userId, amountCents, paymentId, newBalance]);

        await client.query('COMMIT');

        // Notify all of this user's open browser tabs so the balance chip
        // and any open transaction list update without a refresh.
        sendToUser(userId, WS_EVENT.BALANCE_UPDATED, {
            credit_balance_cents: newBalance,
        });

        return {
            id: paymentId,
            user_id: userId,
            amount_cents: amountCents,
            status: 'completed',
            balance_after_cents: newBalance,
            changed: true,
        };
    } catch (err) {
        try { await client.query('ROLLBACK'); } catch { /* ignore */ }
        throw err;
    } finally {
        client.release();
    }
}

export async function expirePayment(stripeSessionId) {
    const r = await pool.query(`
        UPDATE payments SET status = 'expired'
        WHERE stripe_session_id = $1 AND status = 'pending'
        RETURNING id
    `, [stripeSessionId]);
    return r.rowCount > 0;
}

export async function failPayment(stripeSessionId) {
    const r = await pool.query(`
        UPDATE payments SET status = 'failed'
        WHERE stripe_session_id = $1 AND status = 'pending'
        RETURNING id
    `, [stripeSessionId]);
    return r.rowCount > 0;
}
