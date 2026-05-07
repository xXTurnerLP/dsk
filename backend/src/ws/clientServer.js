import { WebSocketServer } from 'ws';
import { verifyToken } from '../jwt.js';
import { deviceRegistry } from './deviceRegistry.js';
import { unknownDeviceRegistry } from './unknownDeviceRegistry.js';
import { WS_EVENT } from '../../../shared/wsEvents.js';

const wss = new WebSocketServer({ noServer: true });
const adminClients = new Set();

// userId -> Set<ws>. One user may have multiple browser tabs open; we want
// targeted events (like "your tap was registered") to reach all of them.
const clientsByUser = new Map();

// The cookie-parser middleware doesn't run on raw http.upgrade events, so
// we parse the auth cookie ourselves to authenticate the WS handshake.
function parseCookies(header) {
    const out = {};
    if (!header) return out;
    for (const part of header.split(';')) {
        const eq = part.indexOf('=');
        if (eq < 0) continue;
        const k = part.slice(0, eq).trim();
        const v = decodeURIComponent(part.slice(eq + 1).trim());
        out[k] = v;
    }
    return out;
}

function rejectUpgrade(socket, status, msg) {
    socket.write(`HTTP/1.1 ${status} ${msg}\r\nConnection: close\r\n\r\n`);
    socket.destroy();
}

function sendJson(ws, event, payload = {}) {
    if (ws.readyState !== ws.OPEN) return;
    try {
        ws.send(JSON.stringify({ event, ...payload }));
    } catch { /* socket may have just closed */ }
}

function setupClient(ws, user) {
    console.log(`[client-ws] connected: user ${user.id} (${user.role})`);
    ws.user = user;
    if (user.role === 'admin') adminClients.add(ws);

    if (!clientsByUser.has(user.id)) clientsByUser.set(user.id, new Set());
    clientsByUser.get(user.id).add(ws);

    sendJson(ws, WS_EVENT.HELLO, { user });

    ws.on('close', () => {
        adminClients.delete(ws);
        const set = clientsByUser.get(user.id);
        if (set) {
            set.delete(ws);
            if (set.size === 0) clientsByUser.delete(user.id);
        }
        console.log(`[client-ws] disconnected: user ${user.id}`);
    });

    ws.on('error', (err) => {
        console.warn(`[client-ws] error for user ${user.id}:`, err.message);
    });
}

export function broadcastToAdmins(event, payload) {
    for (const ws of adminClients) {
        sendJson(ws, event, payload);
    }
}

// Send to every active connection a particular user has open. No-op if
// they have no live tabs (events are not buffered).
export function sendToUser(userId, event, payload) {
    const set = clientsByUser.get(userId);
    if (!set) return;
    for (const ws of set) {
        sendJson(ws, event, payload);
    }
}

// Wire registry events to admin broadcasts at module-init time. As long as
// clientServer is imported (which index.js does), these subscriptions
// stay live for the lifetime of the process.
deviceRegistry.on('connected', (entry) => {
    broadcastToAdmins(WS_EVENT.PARKING_DEVICE_CHANGED, {
        parking_id: entry.parkingId,
        device_online: true,
    });
});
deviceRegistry.on('disconnected', (entry) => {
    broadcastToAdmins(WS_EVENT.PARKING_DEVICE_CHANGED, {
        parking_id: entry.parkingId,
        device_online: false,
    });
});
unknownDeviceRegistry.on('connected', (entry) => {
    broadcastToAdmins(WS_EVENT.UNKNOWN_DEVICE_CHANGED, {
        action: 'connected',
        token: entry.token,
        connected_at: entry.connectedAt,
    });
});
unknownDeviceRegistry.on('disconnected', (entry) => {
    broadcastToAdmins(WS_EVENT.UNKNOWN_DEVICE_CHANGED, {
        action: 'disconnected',
        token: entry.token,
    });
});

export const clientUpgrade = {
    match(url) {
        return url === '/api/ws';
    },
    handle(req, socket, head) {
        const cookies = parseCookies(req.headers.cookie);
        const token = cookies.auth_token;
        if (!token) return rejectUpgrade(socket, 401, 'Unauthorized');

        let claims;
        try {
            claims = verifyToken(token);
        } catch {
            return rejectUpgrade(socket, 401, 'Unauthorized');
        }
        const user = { id: Number(claims.sub), role: claims.role };

        wss.handleUpgrade(req, socket, head, (ws) => {
            setupClient(ws, user);
        });
    },
};
