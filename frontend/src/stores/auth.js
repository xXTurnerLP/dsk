import { defineStore } from 'pinia';
import api from '../api.js';

export const useAuthStore = defineStore('auth', {
    state: () => ({
        // null when unauthenticated. Shape: { id, username, role, credit_balance_cents }
        user: null,
        // false until the first /me probe resolves; the router guard waits on this
        // so guarded routes don't flicker through their unauthenticated state.
        loaded: false,
    }),
    getters: {
        isAuthed: (state) => state.user !== null,
        isAdmin: (state) => state.user?.role === 'admin',
    },
    actions: {
        async fetchMe() {
            try {
                this.user = await api.get('/api/auth/me');
            } catch {
                // 401 (no cookie / expired) and network errors both land here.
                // The UI just shows "please sign in"; we don't distinguish.
                this.user = null;
            } finally {
                this.loaded = true;
            }
        },
        async login(username, password) {
            this.user = await api.post('/api/auth/login', { username, password });
        },
        async register(username, password) {
            this.user = await api.post('/api/auth/register', { username, password });
        },
        async logout() {
            try { await api.post('/api/auth/logout'); }
            finally { this.user = null; }
        },
        // Called by the WS BALANCE_UPDATED listener so the user's credit
        // chip updates without a refetch.
        applyBalanceChange(cents) {
            if (this.user) this.user.credit_balance_cents = cents;
        },
    },
});
