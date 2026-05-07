<script setup>
import { ref, computed, watch, onUnmounted } from 'vue';
import api from '../api.js';
import { useWsStore } from '../stores/ws.js';
import { useParkingsStore } from '../stores/parkings.js';
import { useUsersStore } from '../stores/users.js';
import { useTagsStore } from '../stores/tags.js';
import { WS_EVENT } from '@shared/wsEvents.js';

const props = defineProps({
    open: { type: Boolean, required: true },
});
const emit = defineEmits(['close', 'created']);

const ws = useWsStore();
const parkings = useParkingsStore();
const users = useUsersStore();
const tags = useTagsStore();

const step = ref(1);

const selectedParkingId = ref(null);
const detectedUid = ref('');
const label = ref('');
const userId = ref(null);
const error = ref('');
const submitting = ref(false);

let unsubs = [];

const onlineParkings = computed(
    () => parkings.items.filter((p) => p.device_online)
);
const selectedParking = computed(
    () => parkings.items.find((p) => p.id === selectedParkingId.value)
);

watch(
    () => props.open,
    (open) => {
        if (open) {
            parkings.refresh();
            parkings.startListeningToWs();
            users.refresh();
            resetForm();
        } else {
            cleanupListeners();
            parkings.stopListeningToWs();
        }
    }
);

onUnmounted(() => {
    cleanupListeners();
    parkings.stopListeningToWs();
});

function resetForm() {
    step.value = 1;
    selectedParkingId.value = onlineParkings.value[0]?.id || null;
    detectedUid.value = '';
    label.value = '';
    userId.value = null;
    error.value = '';
    submitting.value = false;
}

function cleanupListeners() {
    for (const u of unsubs) u();
    unsubs = [];
}

async function startTap() {
    if (!selectedParkingId.value) {
        error.value = 'Pick a parking with an online device first';
        return;
    }
    error.value = '';

    unsubs.push(
        ws.on(WS_EVENT.RFID_DETECTED, (p) => {
            if (p.parking_id !== selectedParkingId.value) return;
            detectedUid.value = p.uid_hex;
            label.value = p.uid_hex;
            step.value = 3;
            cleanupListeners();
        }),
        ws.on(WS_EVENT.RFID_REGISTRATION_ERROR, (p) => {
            if (p.parking_id !== selectedParkingId.value) return;
            error.value = p.message;
        }),
        ws.on(WS_EVENT.RFID_REGISTRATION_TIMEOUT, (p) => {
            if (p.parking_id !== selectedParkingId.value) return;
            error.value = 'Timed out — no card was tapped';
            step.value = 1;
            cleanupListeners();
        }),
    );

    try {
        await api.post('/api/admin/rfid-tags/start-registration', {
            parking_id: selectedParkingId.value,
        });
        step.value = 2;
    } catch (e) {
        error.value = e.data?.error || e.message || 'Failed to start';
        cleanupListeners();
    }
}

async function backToPick() {
    cleanupListeners();
    if (selectedParkingId.value) {
        try {
            await api.post('/api/admin/rfid-tags/cancel-registration', {
                parking_id: selectedParkingId.value,
            });
        } catch { /* best effort */ }
    }
    step.value = 1;
    error.value = '';
}

async function save() {
    error.value = '';
    if (!label.value.trim()) {
        error.value = 'Label is required';
        return;
    }
    submitting.value = true;
    try {
        await tags.create({
            uid_hex: detectedUid.value,
            label: label.value.trim(),
            user_id: userId.value,
        });
        emit('created');
        close();
    } catch (e) {
        error.value = e.data?.error || e.message || 'Save failed';
    } finally {
        submitting.value = false;
    }
}

async function close() {
    cleanupListeners();
    if (step.value === 2 && selectedParkingId.value) {
        try {
            await api.post('/api/admin/rfid-tags/cancel-registration', {
                parking_id: selectedParkingId.value,
            });
        } catch { /* best effort */ }
    }
    emit('close');
}
</script>

<template>
    <div
        v-if="open"
        class="fixed inset-0 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center z-50 p-4"
        @click.self="close"
    >
        <div class="bg-slate-900 border border-slate-800 rounded-xl shadow-2xl w-full max-w-md">
            <div class="px-6 py-5 border-b border-slate-800/60">
                <h2 class="text-base font-semibold tracking-tight">Add tag</h2>
                <div class="flex items-center gap-2 mt-2 text-[10px] uppercase tracking-widest">
                    <span :class="step === 1 ? 'text-emerald-400' : 'text-slate-600'">1 · Parking</span>
                    <span class="text-slate-700">→</span>
                    <span :class="step === 2 ? 'text-emerald-400' : 'text-slate-600'">2 · Tap</span>
                    <span class="text-slate-700">→</span>
                    <span :class="step === 3 ? 'text-emerald-400' : 'text-slate-600'">3 · Save</span>
                </div>
            </div>

            <!-- Step 1 -->
            <div v-if="step === 1" class="px-6 py-5 space-y-4">
                <div>
                    <label class="block text-xs uppercase tracking-widest text-slate-500 mb-2">Reader (parking)</label>
                    <p class="text-xs text-slate-600 mb-3">Only parkings whose device is online are listed.</p>
                    <select
                        v-if="onlineParkings.length > 0"
                        v-model="selectedParkingId"
                        class="w-full px-3 py-2 bg-slate-950 border border-slate-800 rounded-md text-slate-100 focus:border-emerald-500 focus:outline-none transition"
                    >
                        <option v-for="p in onlineParkings" :key="p.id" :value="p.id">
                            {{ p.name }}
                        </option>
                    </select>
                    <p v-else class="text-sm text-amber-400">
                        No online devices to register from.
                    </p>
                </div>

                <p v-if="error" class="text-sm text-rose-400">{{ error }}</p>
            </div>

            <!-- Step 2 -->
            <div v-else-if="step === 2" class="px-6 py-8 text-center">
                <div class="inline-flex w-14 h-14 rounded-full border-2 border-emerald-500/30 border-t-emerald-400 animate-spin mb-5"></div>
                <p class="text-sm text-slate-400">Tap a card on</p>
                <p class="text-lg font-semibold mt-1">{{ selectedParking?.name }}</p>
                <p class="text-xs text-slate-600 mt-3">
                    The reader's LCD now says <span class="text-slate-400">"Tap card on reader"</span>. Times out in 60 s.
                </p>

                <p v-if="error" class="text-sm text-rose-400 mt-4">{{ error }}</p>
            </div>

            <!-- Step 3 -->
            <div v-else-if="step === 3" class="px-6 py-5 space-y-4">
                <div class="flex items-center gap-2">
                    <span class="relative flex h-2 w-2">
                        <span class="absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75 animate-ping"></span>
                        <span class="relative inline-flex rounded-full h-2 w-2 bg-emerald-400"></span>
                    </span>
                    <span class="text-xs uppercase tracking-widest text-emerald-400 font-medium">Card detected</span>
                </div>

                <div>
                    <label class="block text-xs uppercase tracking-widest text-slate-500 mb-2">UID</label>
                    <input
                        :value="detectedUid"
                        readonly
                        class="w-full px-3 py-2 bg-slate-950 border border-slate-800 rounded-md text-emerald-300 font-mono text-sm"
                    />
                </div>

                <div>
                    <div class="flex items-baseline justify-between mb-2">
                        <label class="block text-xs uppercase tracking-widest text-slate-500">Label</label>
                        <span class="text-[10px] text-slate-600">defaults to UID</span>
                    </div>
                    <input
                        v-model="label"
                        autofocus
                        required
                        maxlength="64"
                        class="w-full px-3 py-2 bg-slate-950 border border-slate-800 rounded-md text-slate-100 focus:border-emerald-500 focus:outline-none transition"
                    />
                </div>

                <div>
                    <div class="flex items-baseline justify-between mb-2">
                        <label class="block text-xs uppercase tracking-widest text-slate-500">Assign to user</label>
                        <span class="text-[10px] text-slate-600">optional</span>
                    </div>
                    <select
                        v-model="userId"
                        class="w-full px-3 py-2 bg-slate-950 border border-slate-800 rounded-md text-slate-100 focus:border-emerald-500 focus:outline-none transition"
                    >
                        <option :value="null">— Unassigned —</option>
                        <option v-for="u in users.items" :key="u.id" :value="u.id">
                            {{ u.username }} ({{ u.role }})
                        </option>
                    </select>
                </div>

                <p v-if="error" class="text-sm text-rose-400">{{ error }}</p>
            </div>

            <!-- Footer -->
            <div class="px-6 py-4 border-t border-slate-800/60 flex justify-end gap-3">
                <template v-if="step === 1">
                    <button type="button" @click="close" class="px-4 py-2 text-sm text-slate-400 hover:text-slate-100 transition">Cancel</button>
                    <button
                        type="button"
                        @click="startTap"
                        :disabled="onlineParkings.length === 0"
                        class="px-4 py-2 bg-emerald-500 hover:bg-emerald-400 text-emerald-950 disabled:bg-slate-800 disabled:text-slate-500 rounded-md font-medium text-sm transition"
                    >
                        Next
                    </button>
                </template>
                <template v-else-if="step === 2">
                    <button type="button" @click="backToPick" class="px-4 py-2 text-sm text-slate-400 hover:text-slate-100 transition">Back</button>
                    <button type="button" @click="close" class="px-4 py-2 text-sm text-rose-400 hover:text-rose-300 transition">Cancel</button>
                </template>
                <template v-else>
                    <button type="button" @click="close" :disabled="submitting" class="px-4 py-2 text-sm text-slate-400 hover:text-slate-100 transition">Cancel</button>
                    <button
                        type="button"
                        @click="save"
                        :disabled="submitting"
                        class="px-4 py-2 bg-emerald-500 hover:bg-emerald-400 text-emerald-950 disabled:bg-slate-800 disabled:text-slate-500 rounded-md font-medium text-sm transition"
                    >
                        {{ submitting ? 'Saving…' : 'Save tag' }}
                    </button>
                </template>
            </div>
        </div>
    </div>
</template>
