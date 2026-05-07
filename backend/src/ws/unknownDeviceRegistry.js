import { EventEmitter } from 'node:events';

// Tracks WS connections from devices whose token does not (yet) match any
// parking row. They sit here so an admin can see and "claim" them by
// creating a parking with that exact token, at which point the connection
// is hot-promoted into the main deviceRegistry without disconnecting.
//
// Emits:
//   'connected'    (entry) — fresh unknown device socket attached
//   'disconnected' (entry) — socket closed OR was promoted to known
class UnknownDeviceRegistry extends EventEmitter {
    constructor() {
        super();
        this.byToken = new Map();
    }

    register(token, ws) {
        const existing = this.byToken.get(token);
        if (existing && existing.ws !== ws) {
            try { existing.ws.close(1000, 'replaced by newer connection'); }
            catch { /* ignore */ }
        }
        const entry = { token, ws, connectedAt: new Date() };
        this.byToken.set(token, entry);
        this.emit('connected', entry);
    }

    unregister(token, ws) {
        const entry = this.byToken.get(token);
        if (entry && entry.ws === ws) {
            this.byToken.delete(token);
            this.emit('disconnected', entry);
        }
    }

    get(token) {
        return this.byToken.get(token);
    }

    list() {
        return [...this.byToken.values()].map((e) => ({
            token: e.token,
            connected_at: e.connectedAt,
        }));
    }
}

export const unknownDeviceRegistry = new UnknownDeviceRegistry();
