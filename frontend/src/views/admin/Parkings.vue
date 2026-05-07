<script setup>
import { onMounted, onUnmounted, ref } from 'vue';
import { useParkingsStore } from '../../stores/parkings.js';
import AppHeader from '../../components/AppHeader.vue';
import WaitingDevicesPanel from '../../components/WaitingDevicesPanel.vue';
import ParkingFormModal from '../../components/ParkingFormModal.vue';

const store = useParkingsStore();

const modalOpen = ref(false);
const modalInitial = ref(null);
const modalClaimToken = ref(null);
const modalError = ref('');
const modalSubmitting = ref(false);

onMounted(() => {
    store.refresh();
    store.startListeningToWs();
});

onUnmounted(() => {
    store.stopListeningToWs();
});

function openCreate() {
    modalInitial.value = null;
    modalClaimToken.value = null;
    modalError.value = '';
    modalOpen.value = true;
}

function openClaim(device) {
    modalInitial.value = null;
    modalClaimToken.value = device.token;
    modalError.value = '';
    modalOpen.value = true;
}

function openEdit(parking) {
    modalInitial.value = parking;
    modalClaimToken.value = null;
    modalError.value = '';
    modalOpen.value = true;
}

async function onSubmit({ id, payload }) {
    modalError.value = '';
    modalSubmitting.value = true;
    try {
        if (id !== undefined) await store.update(id, payload);
        else await store.create(payload);
        modalOpen.value = false;
    } catch (e) {
        modalError.value = e.data?.error || e.message || 'Save failed';
    } finally {
        modalSubmitting.value = false;
    }
}

async function onDelete(parking) {
    const ok = window.confirm(
        `Delete parking "${parking.name}"?\n\n` +
        `If a device is currently connected, it will be kicked and reappear as an unclaimed device.`
    );
    if (!ok) return;
    try {
        await store.remove(parking.id);
    } catch (e) {
        window.alert(e.data?.error || e.message || 'Delete failed');
    }
}

function euros(cents) {
    return (cents / 100).toLocaleString('en-IE', { style: 'currency', currency: 'EUR' });
}

function freeOf(p) {
    return p.capacity - (p.current_occupancy || 0);
}
</script>

<template>
    <main class="min-h-screen bg-slate-950 text-slate-100">
        <AppHeader />

        <div class="max-w-6xl mx-auto px-6 py-10 space-y-6">
            <div class="flex items-center justify-between">
                <div>
                    <p class="text-xs uppercase tracking-widest text-slate-500 mb-2">Admin</p>
                    <h1 class="text-2xl font-semibold tracking-tight">Parkings</h1>
                </div>
                <button
                    @click="openCreate"
                    class="px-4 py-2 bg-emerald-500 hover:bg-emerald-400 text-emerald-950 rounded-md font-medium transition"
                >
                    New parking
                </button>
            </div>

            <WaitingDevicesPanel
                :devices="store.unknownDevices"
                @claim="openClaim"
            />

            <p v-if="store.error" class="text-sm text-rose-400">{{ store.error }}</p>

            <div
                v-if="!store.loading && store.items.length === 0 && store.unknownDevices.length === 0"
                class="bg-slate-900/50 border border-slate-800/50 rounded-xl p-8 text-center"
            >
                <p class="text-sm text-slate-400 mb-1">No parkings yet</p>
                <p class="text-xs text-slate-600">Create one above, or claim a connected device.</p>
            </div>

            <div
                v-else-if="store.items.length > 0"
                class="bg-slate-900/50 border border-slate-800/50 rounded-xl overflow-hidden"
            >
                <table class="w-full">
                    <thead>
                        <tr class="border-b border-slate-800/50">
                            <th class="text-left px-6 py-3 text-[10px] uppercase tracking-widest text-slate-500 font-medium">Name</th>
                            <th class="text-right px-6 py-3 text-[10px] uppercase tracking-widest text-slate-500 font-medium">Free / Total</th>
                            <th class="text-right px-6 py-3 text-[10px] uppercase tracking-widest text-slate-500 font-medium">€/hour</th>
                            <th class="text-left px-6 py-3 text-[10px] uppercase tracking-widest text-slate-500 font-medium">Token</th>
                            <th class="text-left px-6 py-3 text-[10px] uppercase tracking-widest text-slate-500 font-medium">Status</th>
                            <th class="px-6 py-3"></th>
                        </tr>
                    </thead>
                    <tbody>
                        <tr
                            v-for="p in store.items"
                            :key="p.id"
                            class="border-b border-slate-800/30 last:border-b-0"
                        >
                            <td class="px-6 py-3.5 text-sm font-medium">{{ p.name }}</td>
                            <td class="px-6 py-3.5 text-sm text-right tabular-nums">
                                <span :class="freeOf(p) === 0 ? 'text-rose-400' : 'text-slate-200'">
                                    {{ freeOf(p) }}
                                </span>
                                <span class="text-slate-600"> / {{ p.capacity }}</span>
                            </td>
                            <td class="px-6 py-3.5 text-sm text-right tabular-nums text-slate-300">
                                {{ euros(p.price_per_hour_cents) }}
                            </td>
                            <td class="px-6 py-3.5 font-mono text-xs text-slate-500">{{ p.device_token }}</td>
                            <td class="px-6 py-3.5">
                                <span v-if="p.device_online" class="inline-flex items-center gap-2 text-xs text-emerald-400">
                                    <span class="relative flex h-1.5 w-1.5">
                                        <span class="absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75 animate-ping"></span>
                                        <span class="relative inline-flex rounded-full h-1.5 w-1.5 bg-emerald-400"></span>
                                    </span>
                                    online
                                </span>
                                <span v-else class="inline-flex items-center gap-2 text-xs text-slate-500">
                                    <span class="w-1.5 h-1.5 rounded-full bg-slate-700"></span>
                                    offline
                                </span>
                            </td>
                            <td class="px-6 py-3.5 text-right whitespace-nowrap">
                                <button
                                    @click="openEdit(p)"
                                    class="text-sm text-slate-400 hover:text-slate-100 mr-4 transition"
                                >
                                    Edit
                                </button>
                                <button
                                    @click="onDelete(p)"
                                    class="text-sm text-slate-500 hover:text-rose-400 transition"
                                >
                                    Delete
                                </button>
                            </td>
                        </tr>
                    </tbody>
                </table>
            </div>
        </div>

        <ParkingFormModal
            :open="modalOpen"
            :initial="modalInitial"
            :claim-token="modalClaimToken"
            :error="modalError"
            :submitting="modalSubmitting"
            @close="modalOpen = false"
            @submit="onSubmit"
        />
    </main>
</template>
