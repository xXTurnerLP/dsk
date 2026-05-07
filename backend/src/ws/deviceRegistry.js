import { EventEmitter } from 'node:events';

// In-memory registry of currently-connected firmware sockets, keyed by
// parking_id. The map is the source of truth for "is this parking online?";
// the database row is the source of truth for "does this parking exist?".
//
// Emits:
//   'connected'    (entry)  — fresh device socket attached
//   'disconnected' (entry)  — socket closed (only fires for the active one,
//                             not for sockets that were already replaced)
//   'notif'        (parkingId, notif) — decoded notification from a device
class DeviceRegistry extends EventEmitter {
    constructor() {
        super();
        this.byParking = new Map();
    }

    register(parkingId, deviceToken, ws) {
        // If a previous connection for this parking is still around (e.g. the
        // device rebooted faster than the old TCP socket was reaped), close
        // it explicitly. The unregister path will skip the stale socket
        // because it's no longer the registry's current entry.
        const existing = this.byParking.get(parkingId);
        if (existing && existing.ws !== ws) {
            try { existing.ws.close(1000, 'replaced by newer connection'); } catch { /* ignore */ }
        }
        const entry = {
            ws,
            parkingId,
            deviceToken,
            connectedAt: new Date(),
        };
        this.byParking.set(parkingId, entry);
        this.emit('connected', entry);
    }

    unregister(parkingId, ws) {
        const entry = this.byParking.get(parkingId);
        if (entry && entry.ws === ws) {
            this.byParking.delete(parkingId);
            this.emit('disconnected', entry);
        }
    }

    get(parkingId) {
        return this.byParking.get(parkingId);
    }

    isOnline(parkingId) {
        return this.byParking.has(parkingId);
    }

    onlineParkingIds() {
        return [...this.byParking.keys()];
    }

    // Send a binary buffer to a parking's device. Throws if offline so the
    // caller can decide between 503 (HTTP test endpoint) or queue/skip
    // (FSM background work).
    send(parkingId, buffer) {
        const entry = this.byParking.get(parkingId);
        if (!entry) {
            const err = new Error(`parking ${parkingId} is offline`);
            err.code = 'DEVICE_OFFLINE';
            throw err;
        }
        entry.ws.send(buffer);
    }
}

export const deviceRegistry = new DeviceRegistry();
