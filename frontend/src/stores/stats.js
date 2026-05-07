import { defineStore } from 'pinia';
import api from '../api.js';
import { useWsStore } from './ws.js';
import { WS_EVENT } from '@shared/wsEvents.js';

let unsubscribers = [];

export const useStatsStore = defineStore('stats', {
    state: () => ({
        // Aggregate counters from /api/me/stats
        stats: null,
        // Last 10 sessions from /api/me/sessions
        recentSessions: [],
        loading: false,
        error: null,
    }),
    actions: {
        async refresh() {
            this.loading = true;
            this.error = null;
            try {
                const [stats, sessions] = await Promise.all([
                    api.get('/api/me/stats'),
                    api.get('/api/me/sessions?limit=10'),
                ]);
                this.stats = stats;
                this.recentSessions = sessions;
            } catch (e) {
                this.error = e.data?.error || e.message || 'Failed to load';
            } finally {
                this.loading = false;
            }
        },

        // Refresh on session_ended (numbers move) and balance_updated (a
        // recharge or admin tweak counts as activity to mention nearby).
        startListeningToWs() {
            this.stopListeningToWs();
            const ws = useWsStore();
            unsubscribers.push(
                ws.on(WS_EVENT.SESSION_ENDED, () => this.refresh()),
                ws.on(WS_EVENT.BALANCE_UPDATED, () => this.refresh()),
            );
        },

        stopListeningToWs() {
            for (const u of unsubscribers) u();
            unsubscribers = [];
        },
    },
});
