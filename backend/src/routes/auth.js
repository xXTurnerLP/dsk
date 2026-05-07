import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { pool } from '../db.js';
import { signToken, setAuthCookie, clearAuthCookie } from '../jwt.js';
import { requireAuth } from '../middleware.js';

const router = Router();

const USERNAME_RE = /^[a-z0-9_]{3,32}$/;
const PASSWORD_MIN_LEN = 6;

// Shape returned to the frontend on successful auth or /me. We hand back BIGINT
// columns as Numbers — they're well within JS safe-integer range for any
// realistic user count or balance, and the frontend doesn't want to deal
// with strings for these fields.
function userPayload(row) {
    return {
        id: Number(row.id),
        username: row.username,
        role: row.role,
        credit_balance_cents: Number(row.credit_balance_cents),
    };
}

router.post('/register', async (req, res) => {
    const { username, password } = req.body || {};
    if (typeof username !== 'string' || !USERNAME_RE.test(username)) {
        return res.status(400).json({
            error: 'username must be 3–32 chars, lowercase letters/digits/underscore'
        });
    }
    if (typeof password !== 'string' || password.length < PASSWORD_MIN_LEN) {
        return res.status(400).json({
            error: `password must be at least ${PASSWORD_MIN_LEN} characters`
        });
    }

    const passwordHash = await bcrypt.hash(password, 10);
    try {
        const r = await pool.query(
            `INSERT INTO users (username, password_hash, role)
             VALUES ($1, $2, 'user')
             RETURNING id, username, role, credit_balance_cents`,
            [username, passwordHash]
        );
        const user = userPayload(r.rows[0]);
        setAuthCookie(res, signToken({ userId: user.id, role: user.role }));
        res.status(201).json(user);
    } catch (err) {
        // 23505 = unique_violation in Postgres; the only unique constraint
        // we can hit here is users.username.
        if (err.code === '23505') {
            return res.status(409).json({ error: 'username already taken' });
        }
        throw err;
    }
});

router.post('/login', async (req, res) => {
    const { username, password } = req.body || {};
    if (typeof username !== 'string' || typeof password !== 'string') {
        return res.status(400).json({ error: 'username and password required' });
    }
    const r = await pool.query(
        `SELECT id, username, role, password_hash, credit_balance_cents
         FROM users
         WHERE username = $1`,
        [username]
    );
    if (r.rowCount === 0) {
        return res.status(401).json({ error: 'invalid credentials' });
    }
    const row = r.rows[0];
    const ok = await bcrypt.compare(password, row.password_hash);
    if (!ok) {
        return res.status(401).json({ error: 'invalid credentials' });
    }
    const user = userPayload(row);
    setAuthCookie(res, signToken({ userId: user.id, role: user.role }));
    res.json(user);
});

router.post('/logout', (req, res) => {
    clearAuthCookie(res);
    res.status(204).end();
});

router.get('/me', requireAuth, async (req, res) => {
    const r = await pool.query(
        `SELECT id, username, role, credit_balance_cents
         FROM users
         WHERE id = $1`,
        [req.user.id]
    );
    if (r.rowCount === 0) {
        // Token was valid but the user has been deleted. Clear the cookie
        // so the frontend stops resending it.
        clearAuthCookie(res);
        return res.status(401).json({ error: 'user not found' });
    }
    res.json(userPayload(r.rows[0]));
});

export default router;
