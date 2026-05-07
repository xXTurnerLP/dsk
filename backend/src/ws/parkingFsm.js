// =============================================================================
// Per-parking finite state machine
// -----------------------------------------------------------------------------
// Each parking has a behavioural mode that decides what an inbound RFID tap
// means:
//
//   'idle'         — entry/exit logic. The shared reader handles both
//                    directions: a tap by a user with no active session
//                    creates one (entry); a tap by a user with an active
//                    session at this parking closes it (exit), debits
//                    credit, opens egress.
//   'registering'  — admin is enrolling a new card. The next tap's UID is
//                    pushed up to the admin's browser via WS, the FSM
//                    returns to idle, and the LCD briefly shows
//                    "Registered!" before going back to the idle prompt.
//
// We subscribe to deviceRegistry events at module-init time, so as long as
// this module is imported (index.js does so explicitly) the FSM is live.
// =============================================================================

import { deviceRegistry } from './deviceRegistry.js';
import { encodeLcd, encodeServo, NOTIF, BARRIER } from './deviceProtocol.js';
import { sendToUser, broadcastToAdmins } from './clientServer.js';
import { WS_EVENT } from '../../../shared/wsEvents.js';
import { pool } from '../db.js';

const REGISTRATION_TIMEOUT_MS = 60_000;
const SUCCESS_LCD_MS = 2000;
const OUTCOME_LCD_MS = 3000;
const BARRIER_OPEN_MS = 5000;

// parkingId -> {
//   mode: 'idle' | 'registering',
//   parking?: { id, name },        // cached so we can restore the LCD
//   requestedBy?: number,          // admin user id, only set when 'registering'
//   timer?: NodeJS.Timeout
// }
const states = new Map();

function getOrInitState(parkingId) {
    let s = states.get(parkingId);
    if (!s) {
        s = { mode: 'idle' };
        states.set(parkingId, s);
    }
    return s;
}

function clearTimer(s) {
    if (s.timer) {
        clearTimeout(s.timer);
        s.timer = null;
    }
}

function setIdle(s) {
    clearTimer(s);
    s.mode = 'idle';
    s.requestedBy = undefined;
}

export function modeOf(parkingId) {
    return states.get(parkingId)?.mode || 'idle';
}

// LCD "idle screen": parking name on top, free-spot count on bottom.
// Single source of truth for what the device shows when nothing is
// happening; called whenever we want to revert to that state.
async function pushIdleLcdAsync(parkingId) {
    if (!deviceRegistry.isOnline(parkingId)) return;
    const r = await pool.query(`
        SELECT name, capacity,
               (SELECT COUNT(*)::int FROM parking_sessions s
                WHERE s.parking_id = p.id AND s.exited_at IS NULL) AS occupied
        FROM parkings p
        WHERE p.id = $1
    `, [parkingId]);
    if (r.rowCount === 0) return;
    const { name, capacity, occupied } = r.rows[0];
    const free = capacity - occupied;
    try {
        deviceRegistry.send(parkingId, encodeLcd(name, `Free: ${free}/${capacity}`));
    } catch { /* ignore */ }
}

// Fire-and-forget wrapper for sync call sites.
function pushIdleLcd(parkingId) {
    pushIdleLcdAsync(parkingId).catch((err) => {
        console.error('[fsm] pushIdleLcd failed:', err);
    });
}


// =============================================================================
// Registration mode (admin tag enrollment) — m5
// =============================================================================

export async function startRegistration(parkingId, userId) {
    const r = await pool.query(`SELECT id, name FROM parkings WHERE id = $1`, [parkingId]);
    if (r.rowCount === 0) {
        const err = new Error('parking not found');
        err.code = 'NOT_FOUND';
        throw err;
    }
    const parking = { id: Number(r.rows[0].id), name: r.rows[0].name };

    if (!deviceRegistry.isOnline(parkingId)) {
        const err = new Error('device offline');
        err.code = 'DEVICE_OFFLINE';
        throw err;
    }

    const s = getOrInitState(parkingId);
    if (s.mode !== 'idle') {
        const err = new Error('parking is already in a registration session');
        err.code = 'NOT_IDLE';
        throw err;
    }

    s.mode = 'registering';
    s.parking = parking;
    s.requestedBy = userId;
    s.timer = setTimeout(() => onRegistrationTimeout(parkingId), REGISTRATION_TIMEOUT_MS);

    try {
        deviceRegistry.send(parkingId, encodeLcd('Tap card on', 'reader'));
    } catch (err) {
        // Race: device went offline between the isOnline check and the send.
        setIdle(s);
        s.parking = undefined;
        const e = new Error('device offline');
        e.code = 'DEVICE_OFFLINE';
        throw e;
    }
}

export function cancelRegistration(parkingId) {
    const s = states.get(parkingId);
    if (!s || s.mode !== 'registering') return false;

    setIdle(s);
    s.parking = undefined;
    pushIdleLcd(parkingId);
    return true;
}

function onRegistrationTimeout(parkingId) {
    const s = states.get(parkingId);
    if (!s || s.mode !== 'registering') return;

    const userId = s.requestedBy;
    setIdle(s);
    s.parking = undefined;

    pushIdleLcd(parkingId);
    sendToUser(userId, WS_EVENT.RFID_REGISTRATION_TIMEOUT, { parking_id: parkingId });
}

async function onRfidDuringRegistration(parkingId, uidHex) {
    const s = states.get(parkingId);
    if (!s || s.mode !== 'registering') return;

    const userId = s.requestedBy;

    // Duplicate UID? Stay in registering so the admin can try a different
    // card without re-clicking through the wizard.
    const existing = await pool.query(
        `SELECT label FROM rfid_tags WHERE uid_hex = $1`, [uidHex]
    );
    if (existing.rowCount > 0) {
        sendToUser(userId, WS_EVENT.RFID_REGISTRATION_ERROR, {
            parking_id: parkingId,
            uid_hex: uidHex,
            message: `Card already registered as "${existing.rows[0].label}". Try a different one.`,
        });
        return;
    }

    sendToUser(userId, WS_EVENT.RFID_DETECTED, {
        parking_id: parkingId,
        uid_hex: uidHex,
    });

    setIdle(s);
    s.parking = undefined;

    if (deviceRegistry.isOnline(parkingId)) {
        const tail = uidHex.length > 12 ? uidHex.slice(0, 12) : uidHex;
        try { deviceRegistry.send(parkingId, encodeLcd('Registered!', tail)); }
        catch { /* ignore */ }
        setTimeout(() => {
            if (modeOf(parkingId) === 'idle') pushIdleLcd(parkingId);
        }, SUCCESS_LCD_MS);
    }
}


// =============================================================================
// Idle-mode RFID handling (entry / exit / denied) — m6
// =============================================================================

// All money is integer cents. We store an admin-friendly €/hour figure
// but bill per second: cost grows smoothly rather than jumping at minute
// boundaries, so the user dashboard's live ticker looks alive. Cumulative
// cents are floored — sub-cent precision is dropped at exit time.
function computeAmountDueCents(enteredAtMs, nowMs, pricePerHourCents) {
    const seconds = Math.max(0, Math.floor((nowMs - enteredAtMs) / 1000));
    return Math.floor(seconds * pricePerHourCents / 3600);
}

// LCDs are ASCII-only (firmware filters non-printables). Avoid the € sign.
function formatEurAscii(cents) {
    return `EUR ${(cents / 100).toFixed(2)}`;
}

function truncate(s, n) {
    return (s || '').slice(0, n);
}

async function processIdleRfidTap(parkingId, uidHex) {
    // Tag + (optional) user
    const tagR = await pool.query(`
        SELECT t.id, t.uid_hex, t.label, t.user_id,
               u.username, u.credit_balance_cents
        FROM rfid_tags t
        LEFT JOIN users u ON u.id = t.user_id
        WHERE t.uid_hex = $1
    `, [uidHex]);
    if (tagR.rowCount === 0) return { kind: 'unknown_tag' };

    const t = tagR.rows[0];
    const tag = {
        id: Number(t.id),
        uid_hex: t.uid_hex,
        label: t.label,
        user_id: t.user_id !== null ? Number(t.user_id) : null,
        username: t.username,
        credit_balance_cents: t.credit_balance_cents !== null ? Number(t.credit_balance_cents) : 0,
    };
    if (tag.user_id === null) return { kind: 'unassigned_tag', tag };

    // Parking
    const parkingR = await pool.query(`
        SELECT id, name, capacity, price_per_hour_cents
        FROM parkings WHERE id = $1
    `, [parkingId]);
    if (parkingR.rowCount === 0) return { kind: 'unknown_parking' };
    const p = parkingR.rows[0];
    const parking = {
        id: Number(p.id),
        name: p.name,
        capacity: p.capacity,
        price_per_hour_cents: p.price_per_hour_cents,
    };

    // Active session anywhere?
    const activeR = await pool.query(`
        SELECT s.id, s.parking_id, s.entered_at, p.name AS parking_name
        FROM parking_sessions s
        JOIN parkings p ON p.id = s.parking_id
        WHERE s.user_id = $1 AND s.exited_at IS NULL
        LIMIT 1
    `, [tag.user_id]);

    if (activeR.rowCount > 0) {
        const a = activeR.rows[0];
        const activeSession = {
            id: Number(a.id),
            parking_id: Number(a.parking_id),
            entered_at: a.entered_at,
            parking_name: a.parking_name,
        };
        if (activeSession.parking_id === parkingId) {
            return await tryExit(activeSession, tag, parking);
        }
        return {
            kind: 'already_parked_elsewhere',
            tag, parking,
            other_parking_name: activeSession.parking_name,
        };
    }

    return await tryEntry(tag, parking);
}

async function tryEntry(tag, parking) {
    // Capacity check + insert in the same transaction so two simultaneous
    // entries can't both squeeze into the last spot. We re-count under
    // the SERIALIZABLE isolation level — the simplest fix that keeps
    // the rest of the codebase ORM-free.
    const client = await pool.connect();
    try {
        await client.query('BEGIN ISOLATION LEVEL SERIALIZABLE');

        const occR = await client.query(`
            SELECT COUNT(*)::int AS n FROM parking_sessions
            WHERE parking_id = $1 AND exited_at IS NULL
        `, [parking.id]);
        const occupied = occR.rows[0].n;
        if (occupied >= parking.capacity) {
            await client.query('ROLLBACK');
            return { kind: 'parking_full', tag, parking };
        }

        const sessR = await client.query(`
            INSERT INTO parking_sessions (parking_id, user_id, rfid_tag_id, entered_at)
            VALUES ($1, $2, $3, now())
            RETURNING id, parking_id, user_id, rfid_tag_id, entered_at
        `, [parking.id, tag.user_id, tag.id]);

        await client.query('COMMIT');

        const sr = sessR.rows[0];
        return {
            kind: 'entered',
            session: {
                id: Number(sr.id),
                parking_id: Number(sr.parking_id),
                user_id: Number(sr.user_id),
                rfid_tag_id: Number(sr.rfid_tag_id),
                entered_at: sr.entered_at,
            },
            tag, parking,
            new_occupancy: occupied + 1,
        };
    } catch (err) {
        try { await client.query('ROLLBACK'); } catch { /* ignore */ }
        throw err;
    } finally {
        client.release();
    }
}

async function tryExit(activeSession, tag, parking) {
    const enteredAtMs = new Date(activeSession.entered_at).getTime();
    const amountDue = computeAmountDueCents(enteredAtMs, Date.now(), parking.price_per_hour_cents);

    // Cheap pre-check before opening a transaction. The atomic check is
    // re-done inside the transaction below to handle concurrent debits.
    if (tag.credit_balance_cents < amountDue) {
        return {
            kind: 'insufficient_credit',
            tag, parking,
            amount_due_cents: amountDue,
            balance_cents: tag.credit_balance_cents,
        };
    }

    const client = await pool.connect();
    try {
        await client.query('BEGIN');

        // Conditional debit: only succeeds if balance is still high enough.
        const balR = await client.query(`
            UPDATE users
            SET credit_balance_cents = credit_balance_cents - $1
            WHERE id = $2 AND credit_balance_cents >= $1
            RETURNING credit_balance_cents
        `, [amountDue, tag.user_id]);
        if (balR.rowCount === 0) {
            await client.query('ROLLBACK');
            return {
                kind: 'insufficient_credit',
                tag, parking,
                amount_due_cents: amountDue,
                balance_cents: tag.credit_balance_cents,
            };
        }
        const newBalance = Number(balR.rows[0].credit_balance_cents);

        const sessR = await client.query(`
            UPDATE parking_sessions
            SET exited_at = now(), paid_amount_cents = $1
            WHERE id = $2
            RETURNING exited_at
        `, [amountDue, activeSession.id]);
        const exitedAt = sessR.rows[0].exited_at;

        await client.query(`
            INSERT INTO credit_transactions
                (user_id, delta_cents, reason, parking_session_id, balance_after_cents)
            VALUES ($1, $2, 'parking_session', $3, $4)
        `, [tag.user_id, -amountDue, activeSession.id, newBalance]);

        const occR = await client.query(`
            SELECT COUNT(*)::int AS n FROM parking_sessions
            WHERE parking_id = $1 AND exited_at IS NULL
        `, [parking.id]);
        const newOccupancy = occR.rows[0].n;

        await client.query('COMMIT');

        return {
            kind: 'exited',
            session: { ...activeSession, exited_at: exitedAt, paid_amount_cents: amountDue },
            tag, parking,
            amount_paid_cents: amountDue,
            new_balance_cents: newBalance,
            new_occupancy: newOccupancy,
        };
    } catch (err) {
        try { await client.query('ROLLBACK'); } catch { /* ignore */ }
        throw err;
    } finally {
        client.release();
    }
}

function showOutcomeOnLcd(parkingId, result) {
    if (!deviceRegistry.isOnline(parkingId)) return;
    let buf;
    switch (result.kind) {
        case 'unknown_tag':
            buf = encodeLcd('Unknown card', '');
            break;
        case 'unassigned_tag':
            buf = encodeLcd('Tag unassigned', '');
            break;
        case 'already_parked_elsewhere':
            buf = encodeLcd('Already parked', truncate(result.other_parking_name, 16));
            break;
        case 'parking_full':
            buf = encodeLcd('Parking full', 'Try again later');
            break;
        case 'entered':
            buf = encodeLcd('Welcome!', truncate(result.tag.username || result.tag.label, 16));
            break;
        case 'exited':
            buf = encodeLcd('Goodbye!', `Paid ${formatEurAscii(result.amount_paid_cents)}`);
            break;
        case 'insufficient_credit':
            buf = encodeLcd(`Need ${formatEurAscii(result.amount_due_cents)}`, 'Recharge online');
            break;
        default:
            return;
    }
    try { deviceRegistry.send(parkingId, buf); }
    catch { /* ignore */ }
}

function triggerBarrier(parkingId, result) {
    if (!deviceRegistry.isOnline(parkingId)) return;
    let barrierId;
    if (result.kind === 'entered')      barrierId = BARRIER.INGRESS;
    else if (result.kind === 'exited')  barrierId = BARRIER.EGRESS;
    else return;

    try { deviceRegistry.send(parkingId, encodeServo(barrierId, true)); }
    catch { return; }

    setTimeout(() => {
        if (deviceRegistry.isOnline(parkingId)) {
            try { deviceRegistry.send(parkingId, encodeServo(barrierId, false)); }
            catch { /* ignore */ }
        }
    }, BARRIER_OPEN_MS);
}

function broadcastOutcome(parkingId, result) {
    if (result.kind === 'entered' || result.kind === 'exited') {
        broadcastToAdmins(WS_EVENT.PARKING_OCCUPANCY_CHANGED, {
            parking_id: parkingId,
            current_occupancy: result.new_occupancy,
        });
    }

    if (result.kind === 'entered') {
        sendToUser(result.tag.user_id, WS_EVENT.SESSION_STARTED, {
            session_id: result.session.id,
            parking_id: parkingId,
            parking_name: result.parking.name,
            entered_at: result.session.entered_at,
            price_per_hour_cents: result.parking.price_per_hour_cents,
        });
    } else if (result.kind === 'exited') {
        sendToUser(result.tag.user_id, WS_EVENT.SESSION_ENDED, {
            session_id: result.session.id,
            paid_amount_cents: result.amount_paid_cents,
            exited_at: result.session.exited_at,
        });
        sendToUser(result.tag.user_id, WS_EVENT.BALANCE_UPDATED, {
            credit_balance_cents: result.new_balance_cents,
        });
    } else if (result.kind === 'insufficient_credit') {
        sendToUser(result.tag.user_id, WS_EVENT.SESSION_EXIT_DENIED, {
            parking_id: parkingId,
            parking_name: result.parking.name,
            amount_due_cents: result.amount_due_cents,
            balance_cents: result.balance_cents,
        });
    }
}

async function handleIdleRfid(parkingId, uidHex) {
    let result;
    try {
        result = await processIdleRfidTap(parkingId, uidHex);
    } catch (err) {
        console.error('[fsm] idle RFID error:', err);
        return;
    }

    console.log(`[fsm] parking ${parkingId} tap ${uidHex} -> ${result.kind}`);

    showOutcomeOnLcd(parkingId, result);
    triggerBarrier(parkingId, result);
    broadcastOutcome(parkingId, result);

    setTimeout(() => {
        if (modeOf(parkingId) === 'idle') pushIdleLcd(parkingId);
    }, OUTCOME_LCD_MS);
}


// =============================================================================
// Subscriptions
// =============================================================================

deviceRegistry.on('notif', (parkingId, notif) => {
    if (notif.type === NOTIF.RFID_DETECTED) {
        if (modeOf(parkingId) === 'registering') {
            onRfidDuringRegistration(parkingId, notif.uidHex).catch((err) => {
                console.error('[fsm] error handling RFID (register):', err);
            });
        } else {
            handleIdleRfid(parkingId, notif.uidHex).catch((err) => {
                console.error('[fsm] error handling RFID (idle):', err);
            });
        }
    } else if (notif.type === NOTIF.BOOT || notif.type === NOTIF.INIT) {
        // deviceServer just pushed its own idle LCD on BOOT/INIT (parking
        // name + "Ready"). Override with our richer occupancy idle so the
        // free-spot count is accurate.
        if (modeOf(parkingId) === 'registering') {
            try { deviceRegistry.send(parkingId, encodeLcd('Tap card on', 'reader')); }
            catch { /* ignore */ }
        } else {
            pushIdleLcd(parkingId);
        }
    }
});

deviceRegistry.on('connected', (entry) => {
    // Replace the deviceServer's "Ready" idle screen with one that includes
    // live occupancy. Slight ordering note: deviceServer queues its own
    // idle LCD synchronously before this listener runs, so the device may
    // briefly show "Ready" before this overrides it — fine in practice.
    if (modeOf(entry.parkingId) === 'idle') {
        pushIdleLcd(entry.parkingId);
    }
});

deviceRegistry.on('disconnected', (entry) => {
    const s = states.get(entry.parkingId);
    if (s?.mode === 'registering') {
        const userId = s.requestedBy;
        setIdle(s);
        s.parking = undefined;
        sendToUser(userId, WS_EVENT.RFID_REGISTRATION_ERROR, {
            parking_id: entry.parkingId,
            message: 'Device went offline during registration.',
        });
    }
});
