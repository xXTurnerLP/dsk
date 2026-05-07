import { defineStore } from 'pinia';
import api from '../api.js';
import { useWsStore } from './ws.js';
import { WS_EVENT } from '@shared/wsEvents.js';

let unsubscribers = [];

export const useTransactionsStore = defineStore('transactions', {
    state: () => ({
        items: [],
        loading: false,
        error: null,
    }),
    actions: {
        async refresh() {
            this.loading = true;
            this.error = null;
            try {
                this.items = await api.get('/api/me/transactions');
            } catch (e) {
                this.error = e.data?.error || e.message || 'Failed to load';
            } finally {
                this.loading = false;
            }
        },

        // The server doesn't push individual transaction events, but it
        // does push BALANCE_UPDATED on session-end and recharge-complete —
        // that's our cue to refresh the list. Cheap because /transactions
        // is a single short query.
        startListeningToWs() {
            this.stopListeningToWs();
            const ws = useWsStore();
            unsubscribers.push(
                ws.on(WS_EVENT.BALANCE_UPDATED, () => this.refresh()),
                ws.on(WS_EVENT.SESSION_ENDED, () => this.refresh()),
            );
        },

        stopListeningToWs() {
            for (const u of unsubscribers) u();
            unsubscribers = [];
        },
    },
});
