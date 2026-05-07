import { defineStore } from 'pinia';
import { useAuthStore } from './auth.js';

// Module-scoped non-reactive state. Pinia's reactive proxies don't play
// well with WebSocket instances or Map/Set listener tables, and we don't
// need reactivity on these — only `connected` is observed by views.
let wsInstance = null;
let reconnectTimer = null;
let intentionalClose = false;
const listeners = new Map();

export const useWsStore = defineStore('ws', {
    state: () => ({
        connected: false,
    }),
    actions: {
        connect() {
            if (wsInstance) return;
            const auth = useAuthStore();
            if (!auth.isAuthed) return;

            intentionalClose = false;
            const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
            const ws = new WebSocket(`${proto}//${location.host}/api/ws`);
            wsInstance = ws;

            ws.addEventListener('open', () => {
                this.connected = true;
            });

            ws.addEventListener('close', () => {
                this.connected = false;
                wsInstance = null;
                if (!intentionalClose) {
                    if (reconnectTimer) clearTimeout(reconnectTimer);
                    reconnectTimer = setTimeout(() => this.connect(), 2000);
                }
            });

            ws.addEventListener('message', (e) => {
                let msg;
                try { msg = JSON.parse(e.data); }
                catch { return; }
                const { event, ...payload } = msg;
                const set = listeners.get(event);
                if (set) {
                    for (const cb of set) cb(payload);
                }
            });
        },

        disconnect() {
            intentionalClose = true;
            if (reconnectTimer) {
                clearTimeout(reconnectTimer);
                reconnectTimer = null;
            }
            if (wsInstance) {
                try { wsInstance.close(); } catch { /* ignore */ }
                wsInstance = null;
            }
            this.connected = false;
        },

        // Subscribe to a server-pushed event. Returns an unsubscribe fn.
        on(event, cb) {
            if (!listeners.has(event)) listeners.set(event, new Set());
            listeners.get(event).add(cb);
            return () => this.off(event, cb);
        },

        off(event, cb) {
            listeners.get(event)?.delete(cb);
        },
    },
});
