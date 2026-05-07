import { WebSocketServer } from 'ws';
import { pool } from '../db.js';
import { deviceRegistry } from './deviceRegistry.js';
import { unknownDeviceRegistry } from './unknownDeviceRegistry.js';
import {
    decodeNotif,
    encodeLcd,
    NOTIF,
    notifName,
} from './deviceProtocol.js';

// URL contract: firmware connects to /ws/<device_token>. Tokens are the
// nanoid alphabet plus `-`/`_` so they're URL-path-safe and admin-typeable.
const DEVICE_PATH_RE = /^\/ws\/([A-Za-z0-9_-]+)$/;
const wss = new WebSocketServer({ noServer: true });

function parseDeviceToken(url) {
    const match = url.match(DEVICE_PATH_RE);
    return match ? match[1] : null;
}

async function lookupParkingByToken(token) {
    const r = await pool.query(
        `SELECT id, name, capacity, price_per_hour_cents
         FROM parkings WHERE device_token = $1`,
        [token]
    );
    return r.rowCount > 0 ? r.rows[0] : null;
}

// Idle LCD seed: parking name on top, "Ready" below. Once we track live
// occupancy (m5/m6) this becomes "Free: X/Y" and is re-pushed whenever the
// count changes.
function idleLcd(parking) {
    return encodeLcd(parking.name, 'Ready');
}

function setupKnownConnection(ws, parking, token) {
    const parkingId = Number(parking.id);
    console.log(`[device] connected: parking ${parkingId} "${parking.name}" (token ${token})`);
    deviceRegistry.register(parkingId, token, ws);

    try {
        ws.send(idleLcd(parking));
    } catch (err) {
        console.warn(`[device] parking ${parkingId}: initial LCD send failed:`, err.message);
    }

    ws.on('message', (raw) => {
        let notif;
        try {
            notif = decodeNotif(raw);
        } catch (err) {
            console.warn(`[device] parking ${parkingId}: malformed packet — ${err.message}`);
            return;
        }

        const name = notifName(notif.type);
        switch (notif.type) {
            case NOTIF.RFID_DETECTED:
                console.log(`[device] parking ${parkingId}: ${name} uid=${notif.uidHex}`);
                break;
            case NOTIF.BARRIER_DONE:
                console.log(`[device] parking ${parkingId}: ${name} barrier=${notif.barrierId} open=${notif.isOpen}`);
                break;
            case NOTIF.ERROR:
                console.warn(`[device] parking ${parkingId}: ${name} "${notif.message}"`);
                break;
            case NOTIF.ACK:
                console.log(`[device] parking ${parkingId}: ${name} cmd=0x${notif.cmdId.toString(16).padStart(2, '0')}`);
                break;
            default:
                console.log(`[device] parking ${parkingId}: ${name}`);
        }

        // BOOT/INIT mean the device just power-cycled — its LCD is back to
        // the firmware's "Booting…" / WiFi status text, so re-seed our state.
        if (notif.type === NOTIF.BOOT || notif.type === NOTIF.INIT) {
            try { ws.send(idleLcd(parking)); }
            catch { /* socket may already be gone */ }
        }

        deviceRegistry.emit('notif', parkingId, notif);
    });

    ws.on('close', (code, reason) => {
        const reasonStr = reason && reason.length ? reason.toString() : 'n/a';
        console.log(`[device] disconnected: parking ${parkingId} (code=${code}, reason=${reasonStr})`);
        deviceRegistry.unregister(parkingId, ws);
    });

    ws.on('error', (err) => {
        console.warn(`[device] parking ${parkingId}: socket error:`, err.message);
    });
}

// Connection from a token that doesn't (yet) match any parking. We accept
// the upgrade so the device stays connected, but bind no message handler —
// inbound notifications are silently dropped, and we never push anything
// back. Admin can claim it from the UI to promote it into the known set.
function setupUnknownConnection(ws, token) {
    console.log(`[device] unknown device connected (token ${token})`);
    unknownDeviceRegistry.register(token, ws);

    ws.on('close', (code, reason) => {
        const reasonStr = reason && reason.length ? reason.toString() : 'n/a';
        console.log(`[device] unknown device disconnected (token ${token}, code=${code}, reason=${reasonStr})`);
        unknownDeviceRegistry.unregister(token, ws);
    });

    ws.on('error', (err) => {
        console.warn(`[device] unknown device error (token ${token}):`, err.message);
    });
}

// Promote an unknown device's open WS into a known parking — called when an
// admin creates a parking with a token that's currently in the unknown set.
// Returns true if a connection was promoted, false if the token wasn't in
// the unknown set (in which case the parking stays "offline" until a
// firmware connection lands).
export function promoteUnknownToKnown(token, parking) {
    const entry = unknownDeviceRegistry.get(token);
    if (!entry) return false;

    unknownDeviceRegistry.unregister(token, entry.ws);
    // Strip the unknown-side handlers so the close/error listeners we
    // attach in setupKnownConnection are the only ones that fire.
    entry.ws.removeAllListeners('close');
    entry.ws.removeAllListeners('error');
    setupKnownConnection(entry.ws, parking, token);
    return true;
}

export const deviceUpgrade = {
    match(url) {
        return parseDeviceToken(url) !== null;
    },
    handle(req, socket, head) {
        (async () => {
            const token = parseDeviceToken(req.url || '');
            if (!token) {
                try { socket.destroy(); } catch { /* ignore */ }
                return;
            }
            try {
                const parking = await lookupParkingByToken(token);
                wss.handleUpgrade(req, socket, head, (ws) => {
                    if (parking) setupKnownConnection(ws, parking, token);
                    else setupUnknownConnection(ws, token);
                });
            } catch (err) {
                console.error('[device] upgrade error:', err);
                try { socket.destroy(); } catch { /* ignore */ }
            }
        })();
    },
};
