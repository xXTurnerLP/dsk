import { defineStore } from 'pinia';
import api from '../api.js';

export const useTagsStore = defineStore('tags', {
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
                this.items = await api.get('/api/admin/rfid-tags');
            } catch (e) {
                this.error = e.data?.error || e.message || 'Failed to load';
            } finally {
                this.loading = false;
            }
        },
        async create(payload) {
            const created = await api.post('/api/admin/rfid-tags', payload);
            this.items = [...this.items, created].sort((a, b) => a.id - b.id);
            return created;
        },
        async update(id, payload) {
            const updated = await api.patch(`/api/admin/rfid-tags/${id}`, payload);
            const idx = this.items.findIndex((t) => t.id === id);
            if (idx >= 0) this.items[idx] = updated;
            return updated;
        },
        async remove(id) {
            await api.delete(`/api/admin/rfid-tags/${id}`);
            this.items = this.items.filter((t) => t.id !== id);
        },
    },
});
