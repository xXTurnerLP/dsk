import { defineStore } from 'pinia';
import api from '../api.js';
import { useWsStore } from './ws.js';
import { WS_EVENT } from '@shared/wsEvents.js';

let unsubscribers = [];

export const useParkingsStore = defineStore('parkings', {
    state: () => ({
        items: [],
        unknownDevices: [],
        loading: false,
        error: null,
    }),
    actions: {
        async refresh() {
            this.loading = true;
            this.error = null;
            try {
                const [parkings, unknowns] = await Promise.all([
                    api.get('/api/admin/parkings'),
                    api.get('/api/admin/devices/unknown'),
                ]);
                this.items = parkings;
                this.unknownDevices = unknowns;
            } catch (e) {
                this.error = e.data?.error || e.message || 'Failed to load';
            } finally {
                this.loading = false;
            }
        },

        async create(payload) {
            const created = await api.post('/api/admin/parkings', payload);
            this.items = [...this.items, created].sort((a, b) => a.id - b.id);
            return created;
        },

        async update(id, payload) {
            const updated = await api.patch(`/api/admin/parkings/${id}`, payload);
            const idx = this.items.findIndex((p) => p.id === id);
            if (idx >= 0) this.items[idx] = updated;
            return updated;
        },

        async remove(id) {
            await api.delete(`/api/admin/parkings/${id}`);
            this.items = this.items.filter((p) => p.id !== id);
        },

        // -- Server-pushed updates (via WS) -----------------------------------

        applyDeviceChange({ parking_id, device_online }) {
            const p = this.items.find((p) => p.id === parking_id);
            if (p) p.device_online = device_online;
        },

        applyOccupancyChange({ parking_id, current_occupancy }) {
            const p = this.items.find((p) => p.id === parking_id);
            if (p) p.current_occupancy = current_occupancy;
        },

        applyUnknownChange(payload) {
            const { action, token, connected_at } = payload;
            if (action === 'connected') {
                if (!this.unknownDevices.some((d) => d.token === token)) {
                    this.unknownDevices = [...this.unknownDevices, { token, connected_at }];
                }
            } else if (action === 'disconnected') {
                this.unknownDevices = this.unknownDevices.filter((d) => d.token !== token);
            }
        },

        startListeningToWs() {
            this.stopListeningToWs();
            const ws = useWsStore();
            unsubscribers.push(
                ws.on(WS_EVENT.PARKING_DEVICE_CHANGED, (p) => this.applyDeviceChange(p)),
                ws.on(WS_EVENT.PARKING_OCCUPANCY_CHANGED, (p) => this.applyOccupancyChange(p)),
                ws.on(WS_EVENT.UNKNOWN_DEVICE_CHANGED, (p) => this.applyUnknownChange(p)),
            );
        },

        stopListeningToWs() {
            for (const u of unsubscribers) u();
            unsubscribers = [];
        },
    },
});
