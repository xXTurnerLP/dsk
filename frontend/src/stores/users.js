import { defineStore } from 'pinia';
import api from '../api.js';

export const useUsersStore = defineStore('users', {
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
                this.items = await api.get('/api/admin/users');
            } catch (e) {
                this.error = e.data?.error || e.message || 'Failed to load';
            } finally {
                this.loading = false;
            }
        },
    },
});
