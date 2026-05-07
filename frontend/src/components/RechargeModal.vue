<script setup>
import { ref, computed } from 'vue';
import api from '../api.js';

const props = defineProps({
    open: { type: Boolean, required: true },
});
const emit = defineEmits(['close']);

const PRESETS = [5, 10, 20, 50];

const selectedPreset = ref(10);
const customEur = ref('');
const submitting = ref(false);
const error = ref('');

const isCustom = computed(() => selectedPreset.value === null);

const amountCents = computed(() => {
    if (selectedPreset.value !== null) return selectedPreset.value * 100;
    const v = parseFloat(customEur.value);
    if (!Number.isFinite(v)) return null;
    return Math.round(v * 100);
});

const amountValid = computed(
    () => amountCents.value !== null && amountCents.value >= 100 && amountCents.value <= 500_00
);

function pickPreset(eur) {
    selectedPreset.value = eur;
    customEur.value = '';
    error.value = '';
}

function pickCustom() {
    selectedPreset.value = null;
    error.value = '';
}

async function submit() {
    error.value = '';
    if (!amountValid.value) {
        error.value = 'Enter an amount between €1 and €500';
        return;
    }
    submitting.value = true;
    try {
        const r = await api.post('/api/me/recharge', { amount_cents: amountCents.value });
        window.location.href = r.checkout_url;
    } catch (e) {
        error.value = e.data?.error || e.message || 'Failed to start payment';
        submitting.value = false;
    }
}

function close() {
    if (!submitting.value) emit('close');
}

function euros(cents) {
    return (cents / 100).toLocaleString('en-IE', { style: 'currency', currency: 'EUR' });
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
                <h2 class="text-base font-semibold tracking-tight">Recharge credit</h2>
                <p class="text-xs text-slate-500 mt-0.5">
                    Stripe test mode · card <code class="text-emerald-400/90">4242 4242 4242 4242</code>
                </p>
            </div>

            <div class="px-6 py-5 space-y-4">
                <div>
                    <label class="block text-xs uppercase tracking-widest text-slate-500 mb-3">Amount</label>
                    <div class="grid grid-cols-4 gap-2 mb-2">
                        <button
                            v-for="p in PRESETS"
                            :key="p"
                            type="button"
                            @click="pickPreset(p)"
                            class="px-3 py-2.5 rounded-md font-medium transition border tabular-nums"
                            :class="selectedPreset === p
                                ? 'bg-emerald-500 hover:bg-emerald-400 border-emerald-400 text-emerald-950'
                                : 'bg-slate-950 hover:bg-slate-800 border-slate-800 text-slate-200'"
                        >
                            €{{ p }}
                        </button>
                    </div>
                    <button
                        type="button"
                        @click="pickCustom"
                        class="w-full px-3 py-2 rounded-md font-medium transition border text-sm"
                        :class="isCustom
                            ? 'bg-emerald-500 hover:bg-emerald-400 border-emerald-400 text-emerald-950'
                            : 'bg-slate-950 hover:bg-slate-800 border-slate-800 text-slate-200'"
                    >
                        Custom amount
                    </button>
                </div>

                <input
                    v-if="isCustom"
                    v-model="customEur"
                    type="text"
                    inputmode="decimal"
                    placeholder="e.g. 7.50"
                    autofocus
                    class="w-full px-3 py-2 bg-slate-950 border border-slate-800 rounded-md text-slate-100 placeholder:text-slate-600 focus:border-emerald-500 focus:outline-none transition tabular-nums"
                />

                <p v-if="error" class="text-sm text-rose-400">{{ error }}</p>
            </div>

            <div class="px-6 py-4 border-t border-slate-800/60 flex justify-end gap-3">
                <button
                    type="button"
                    @click="close"
                    :disabled="submitting"
                    class="px-4 py-2 text-sm text-slate-400 hover:text-slate-100 transition"
                >
                    Cancel
                </button>
                <button
                    type="button"
                    @click="submit"
                    :disabled="submitting || !amountValid"
                    class="px-4 py-2 bg-emerald-500 hover:bg-emerald-400 text-emerald-950 disabled:bg-slate-800 disabled:text-slate-500 rounded-md font-medium text-sm transition"
                >
                    {{ submitting
                        ? 'Redirecting…'
                        : amountCents !== null ? `Pay ${euros(amountCents)}` : 'Pay' }}
                </button>
            </div>
        </div>
    </div>
</template>
