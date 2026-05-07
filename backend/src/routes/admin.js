import { Router } from 'express';
import { customAlphabet } from 'nanoid';
import { pool } from '../db.js';
import { requireAdmin } from '../middleware.js';
import { deviceRegistry } from '../ws/deviceRegistry.js';
import { unknownDeviceRegistry } from '../ws/unknownDeviceRegistry.js';
import { promoteUnknownToKnown } from '../ws/deviceServer.js';
import { encodeLcd, encodeServo, BARRIER } from '../ws/deviceProtocol.js';
import { startRegistration, cancelRegistration } from '../ws/parkingFsm.js';
import { sendToUser } from '../ws/clientServer.js';
import { WS_EVENT } from '../../../shared/wsEvents.js';

const router = Router();
router.use(requireAdmin);

const TOKEN_RE = /^[A-Za-z0-9_-]{1,64}$/;
const UID_HEX_RE = /^[0-9a-f]+$/;
const newDeviceToken = customAlphabet('abcdefghijklmnopqrstuvwxyz0123456789', 20);

// -- Parking DTO + CRUD ------------------------------------------------------

function parkingDto(row, currentOccupancy) {
    return {
        id: Number(row.id),
        name: row.name,
        capacity: row.capacity,
        price_per_hour_cents: row.price_per_hour_cents,
        device_token: row.device_token,
        device_online: deviceRegistry.isOnline(Number(row.id)),
        current_occupancy: currentOccupancy,
        created_at: row.created_at,
    };
}

async function fetchParkingOccupancy(parkingId) {
    const r = await pool.query(`
        SELECT COUNT(*)::int AS n FROM parking_sessions
        WHERE parking_id = $1 AND exited_at IS NULL
    `, [parkingId]);
    return r.rows[0].n;
}

router.get('/parkings', async (req, res) => {
    // Single query with a correlated subselect for occupancy. Cheap on
    // small datasets; if this ever lists thousands of parkings we'd
    // switch to a GROUP BY join.
    const r = await pool.query(`
        SELECT p.id, p.name, p.capacity, p.price_per_hour_cents,
               p.device_token, p.created_at,
               (SELECT COUNT(*)::int FROM parking_sessions s
                WHERE s.parking_id = p.id AND s.exited_at IS NULL) AS current_occupancy
        FROM parkings p
        ORDER BY p.id
    `);
    res.json(r.rows.map((row) => parkingDto(row, row.current_occupancy)));
});

router.post('/parkings', async (req, res) => {
    const { name, capacity, price_per_hour_cents, device_token } = req.body || {};
    if (typeof name !== 'string' || !name.trim()) {
        return res.status(400).json({ error: 'name required' });
    }
    if (!Number.isInteger(capacity) || capacity <= 0) {
        return res.status(400).json({ error: 'capacity must be a positive integer' });
    }
    const price = Number.isInteger(price_per_hour_cents) ? price_per_hour_cents : 400;
    if (price < 0) {
        return res.status(400).json({ error: 'price_per_hour_cents must be >= 0' });
    }

    let token;
    if (device_token !== undefined && device_token !== null) {
        if (typeof device_token !== 'string' || !TOKEN_RE.test(device_token)) {
            return res.status(400).json({ error: 'device_token must match [A-Za-z0-9_-]{1,64}' });
        }
        token = device_token;
    } else {
        token = newDeviceToken();
    }

    let row;
    try {
        const r = await pool.query(
            `INSERT INTO parkings (name, capacity, price_per_hour_cents, device_token)
             VALUES ($1, $2, $3, $4)
             RETURNING id, name, capacity, price_per_hour_cents, device_token, created_at`,
            [name.trim(), capacity, price, token]
        );
        row = r.rows[0];
    } catch (err) {
        if (err.code === '23505') {
            return res.status(409).json({ error: 'device_token already in use' });
        }
        throw err;
    }

    promoteUnknownToKnown(token, row);
    res.status(201).json(parkingDto(row, 0));
});

router.patch('/parkings/:id', async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isFinite(id)) return res.status(400).json({ error: 'bad id' });

    const { name, capacity, price_per_hour_cents } = req.body || {};
    const sets = [];
    const params = [];

    if (name !== undefined) {
        if (typeof name !== 'string' || !name.trim()) {
            return res.status(400).json({ error: 'name must be a non-empty string' });
        }
        params.push(name.trim());
        sets.push(`name = $${params.length}`);
    }
    if (capacity !== undefined) {
        if (!Number.isInteger(capacity) || capacity <= 0) {
            return res.status(400).json({ error: 'capacity must be a positive integer' });
        }
        params.push(capacity);
        sets.push(`capacity = $${params.length}`);
    }
    if (price_per_hour_cents !== undefined) {
        if (!Number.isInteger(price_per_hour_cents) || price_per_hour_cents < 0) {
            return res.status(400).json({ error: 'price_per_hour_cents must be >= 0' });
        }
        params.push(price_per_hour_cents);
        sets.push(`price_per_hour_cents = $${params.length}`);
    }
    if (sets.length === 0) {
        return res.status(400).json({ error: 'no fields to update' });
    }

    params.push(id);
    const r = await pool.query(
        `UPDATE parkings SET ${sets.join(', ')}
         WHERE id = $${params.length}
         RETURNING id, name, capacity, price_per_hour_cents, device_token, created_at`,
        params
    );
    if (r.rowCount === 0) return res.status(404).json({ error: 'parking not found' });
    res.json(parkingDto(r.rows[0], await fetchParkingOccupancy(id)));
});

router.delete('/parkings/:id', async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isFinite(id)) return res.status(400).json({ error: 'bad id' });

    try {
        const r = await pool.query(
            `DELETE FROM parkings WHERE id = $1 RETURNING id`,
            [id]
        );
        if (r.rowCount === 0) return res.status(404).json({ error: 'parking not found' });
    } catch (err) {
        if (err.code === '23503') {
            return res.status(409).json({
                error: 'parking has dependent records (sessions or tags); remove them first'
            });
        }
        throw err;
    }

    const entry = deviceRegistry.get(id);
    if (entry) {
        try { entry.ws.close(1000, 'parking deleted'); } catch { /* ignore */ }
    }

    res.status(204).end();
});

router.get('/devices/unknown', (req, res) => {
    res.json(unknownDeviceRegistry.list());
});


// -- Users (admin-readable directory used by tag assignment dropdown) --------

function userDto(row) {
    return {
        id: Number(row.id),
        username: row.username,
        role: row.role,
        credit_balance_cents: Number(row.credit_balance_cents),
        created_at: row.created_at,
    };
}

router.get('/users', async (req, res) => {
    const r = await pool.query(
        `SELECT id, username, role, credit_balance_cents, created_at
         FROM users
         ORDER BY id`
    );
    res.json(r.rows.map(userDto));
});

// Manual credit adjustment — useful for demos, refunds, and the smoke
// test. Not written to the credit_transactions ledger because the schema's
// CHECK constraint only allows entries tied to a payment or a parking
// session; admin adjustments are a back-office operation and stay
// out-of-band.
router.post('/users/:id/adjust-credit', async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isFinite(id)) return res.status(400).json({ error: 'bad id' });
    const { delta_cents } = req.body || {};
    if (!Number.isInteger(delta_cents)) {
        return res.status(400).json({ error: 'delta_cents (integer) required' });
    }

    const r = await pool.query(`
        UPDATE users
        SET credit_balance_cents = credit_balance_cents + $1
        WHERE id = $2 AND credit_balance_cents + $1 >= 0
        RETURNING credit_balance_cents
    `, [delta_cents, id]);
    if (r.rowCount === 0) {
        const exists = await pool.query('SELECT 1 FROM users WHERE id = $1', [id]);
        if (exists.rowCount === 0) {
            return res.status(404).json({ error: 'user not found' });
        }
        return res.status(400).json({ error: 'adjustment would make balance negative' });
    }

    const newBalance = Number(r.rows[0].credit_balance_cents);
    sendToUser(id, WS_EVENT.BALANCE_UPDATED, { credit_balance_cents: newBalance });
    res.json({ credit_balance_cents: newBalance });
});


// -- RFID tags ---------------------------------------------------------------

function tagDto(row) {
    return {
        id: Number(row.id),
        uid_hex: row.uid_hex,
        label: row.label,
        user_id: row.user_id !== null ? Number(row.user_id) : null,
        user_username: row.user_username || null,
        created_at: row.created_at,
    };
}

async function fetchTagById(id) {
    const r = await pool.query(`
        SELECT t.id, t.uid_hex, t.label, t.user_id, t.created_at,
               u.username AS user_username
        FROM rfid_tags t
        LEFT JOIN users u ON u.id = t.user_id
        WHERE t.id = $1`, [id]);
    return r.rowCount > 0 ? tagDto(r.rows[0]) : null;
}

router.get('/rfid-tags', async (req, res) => {
    const r = await pool.query(`
        SELECT t.id, t.uid_hex, t.label, t.user_id, t.created_at,
               u.username AS user_username
        FROM rfid_tags t
        LEFT JOIN users u ON u.id = t.user_id
        ORDER BY t.id`);
    res.json(r.rows.map(tagDto));
});

router.post('/rfid-tags', async (req, res) => {
    const { uid_hex, label, user_id } = req.body || {};
    if (typeof uid_hex !== 'string' || !UID_HEX_RE.test(uid_hex)) {
        return res.status(400).json({ error: 'uid_hex must be lowercase hex' });
    }
    if (uid_hex.length === 0 || uid_hex.length % 2 !== 0 || uid_hex.length > 20) {
        return res.status(400).json({ error: 'uid_hex must be 1-10 bytes (2-20 hex chars)' });
    }
    if (typeof label !== 'string' || !label.trim()) {
        return res.status(400).json({ error: 'label required' });
    }
    if (label.length > 64) {
        return res.status(400).json({ error: 'label too long (max 64 chars)' });
    }
    let userIdValue = null;
    if (user_id !== undefined && user_id !== null) {
        if (!Number.isInteger(user_id)) {
            return res.status(400).json({ error: 'user_id must be an integer or null' });
        }
        userIdValue = user_id;
    }

    let newId;
    try {
        const r = await pool.query(
            `INSERT INTO rfid_tags (uid_hex, label, user_id)
             VALUES ($1, $2, $3)
             RETURNING id`,
            [uid_hex, label.trim(), userIdValue]
        );
        newId = r.rows[0].id;
    } catch (err) {
        if (err.code === '23505') {
            return res.status(409).json({ error: 'uid_hex already registered' });
        }
        if (err.code === '23503') {
            return res.status(400).json({ error: 'user_id does not exist' });
        }
        throw err;
    }

    res.status(201).json(await fetchTagById(newId));
});

router.patch('/rfid-tags/:id', async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isFinite(id)) return res.status(400).json({ error: 'bad id' });

    const { label, user_id } = req.body || {};
    const sets = [];
    const params = [];

    if (label !== undefined) {
        if (typeof label !== 'string' || !label.trim()) {
            return res.status(400).json({ error: 'label must be a non-empty string' });
        }
        if (label.length > 64) {
            return res.status(400).json({ error: 'label too long (max 64 chars)' });
        }
        params.push(label.trim());
        sets.push(`label = $${params.length}`);
    }
    if (user_id !== undefined) {
        if (user_id !== null && !Number.isInteger(user_id)) {
            return res.status(400).json({ error: 'user_id must be an integer or null' });
        }
        params.push(user_id);
        sets.push(`user_id = $${params.length}`);
    }
    if (sets.length === 0) {
        return res.status(400).json({ error: 'no fields to update' });
    }

    params.push(id);
    let updatedId;
    try {
        const r = await pool.query(
            `UPDATE rfid_tags SET ${sets.join(', ')}
             WHERE id = $${params.length}
             RETURNING id`,
            params
        );
        if (r.rowCount === 0) return res.status(404).json({ error: 'tag not found' });
        updatedId = r.rows[0].id;
    } catch (err) {
        if (err.code === '23503') {
            return res.status(400).json({ error: 'user_id does not exist' });
        }
        throw err;
    }

    res.json(await fetchTagById(updatedId));
});

router.delete('/rfid-tags/:id', async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isFinite(id)) return res.status(400).json({ error: 'bad id' });

    try {
        const r = await pool.query(`DELETE FROM rfid_tags WHERE id = $1 RETURNING id`, [id]);
        if (r.rowCount === 0) return res.status(404).json({ error: 'tag not found' });
    } catch (err) {
        if (err.code === '23503') {
            return res.status(409).json({ error: 'tag has dependent sessions; remove them first' });
        }
        throw err;
    }
    res.status(204).end();
});


// -- Tap-to-register flow ----------------------------------------------------

router.post('/rfid-tags/start-registration', async (req, res) => {
    const { parking_id } = req.body || {};
    if (!Number.isInteger(parking_id)) {
        return res.status(400).json({ error: 'parking_id (integer) required' });
    }
    try {
        await startRegistration(parking_id, req.user.id);
        res.json({ ok: true });
    } catch (err) {
        if (err.code === 'NOT_FOUND')      return res.status(404).json({ error: 'parking not found' });
        if (err.code === 'DEVICE_OFFLINE') return res.status(503).json({ error: 'device offline' });
        if (err.code === 'NOT_IDLE')       return res.status(409).json({ error: 'parking is already in a registration session' });
        throw err;
    }
});

router.post('/rfid-tags/cancel-registration', (req, res) => {
    const { parking_id } = req.body || {};
    if (!Number.isInteger(parking_id)) {
        return res.status(400).json({ error: 'parking_id (integer) required' });
    }
    cancelRegistration(parking_id);
    res.json({ ok: true });
});


// -- Wiring test endpoints ---------------------------------------------------
// These let an admin push a single command to a device's hardware without
// going through any state machine. Useful for verifying the WS link from a
// browser console or curl during bring-up. They do NOT update DB state.

router.post('/parkings/:id/test/lcd', (req, res) => {
    const parkingId = Number(req.params.id);
    if (!Number.isFinite(parkingId)) {
        return res.status(400).json({ error: 'bad parking id' });
    }
    const { top = null, bottom = null } = req.body || {};
    if (top !== null && typeof top !== 'string') {
        return res.status(400).json({ error: 'top must be a string or null' });
    }
    if (bottom !== null && typeof bottom !== 'string') {
        return res.status(400).json({ error: 'bottom must be a string or null' });
    }
    try {
        deviceRegistry.send(parkingId, encodeLcd(top, bottom));
        res.json({ ok: true });
    } catch (err) {
        if (err.code === 'DEVICE_OFFLINE') {
            return res.status(503).json({ error: 'device offline' });
        }
        throw err;
    }
});

router.post('/parkings/:id/test/barrier', (req, res) => {
    const parkingId = Number(req.params.id);
    if (!Number.isFinite(parkingId)) {
        return res.status(400).json({ error: 'bad parking id' });
    }
    const { which, open } = req.body || {};
    const barrierId =
        which === 'ingress' ? BARRIER.INGRESS :
        which === 'egress'  ? BARRIER.EGRESS  :
        null;
    if (barrierId === null) {
        return res.status(400).json({ error: 'which must be "ingress" or "egress"' });
    }
    if (typeof open !== 'boolean') {
        return res.status(400).json({ error: 'open must be a boolean' });
    }
    try {
        deviceRegistry.send(parkingId, encodeServo(barrierId, open));
        res.json({ ok: true });
    } catch (err) {
        if (err.code === 'DEVICE_OFFLINE') {
            return res.status(503).json({ error: 'device offline' });
        }
        throw err;
    }
});

export default router;
