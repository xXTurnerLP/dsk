import { defineStore } from 'pinia';
import api from '../api.js';
import { useWsStore } from './ws.js';
import { useAuthStore } from './auth.js';
import { WS_EVENT } from '@shared/wsEvents.js';

let unsubscribers = [];

export const useMeStore = defineStore('me', {
    state: () => ({
        // null = not currently parked. Shape:
        //   { id, parking_id, parking_name, entered_at, price_per_hour_cents }
        activeSession: null,
        // Last "couldn't leave" notice, dismissable.
        lastExitDenied: null,
        loaded: false,
        error: null,
    }),
    actions: {
        async refresh() {
            try {
                const r = await api.get('/api/me/active-session');
                this.activeSession = r.session;
                this.error = null;
            } catch (e) {
                this.error = e.data?.error || e.message || 'Failed to load';
            } finally {
                this.loaded = true;
            }
        },

        applySessionStarted(p) {
            this.activeSession = {
                id: p.session_id,
                parking_id: p.parking_id,
                parking_name: p.parking_name,
                entered_at: p.entered_at,
                price_per_hour_cents: p.price_per_hour_cents,
            };
        },

        applySessionEnded() {
            this.activeSession = null;
        },

        applyExitDenied(p) {
            this.lastExitDenied = {
                parking_id: p.parking_id,
                parking_name: p.parking_name,
                amount_due_cents: p.amount_due_cents,
                balance_cents: p.balance_cents,
                at: Date.now(),
            };
        },

        dismissExitDenied() {
            this.lastExitDenied = null;
        },

        startListeningToWs() {
            this.stopListeningToWs();
            const ws = useWsStore();
            const auth = useAuthStore();
            unsubscribers.push(
                ws.on(WS_EVENT.SESSION_STARTED, (p) => this.applySessionStarted(p)),
                ws.on(WS_EVENT.SESSION_ENDED,   () => this.applySessionEnded()),
                ws.on(WS_EVENT.SESSION_EXIT_DENIED, (p) => this.applyExitDenied(p)),
                ws.on(WS_EVENT.BALANCE_UPDATED, (p) => auth.applyBalanceChange(p.credit_balance_cents)),
            );
        },

        stopListeningToWs() {
            for (const u of unsubscribers) u();
            unsubscribers = [];
        },
    },
});
