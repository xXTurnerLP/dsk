<script setup>
import { ref, computed, watch } from 'vue';
import api from '../api.js';

const props = defineProps({
    user: { type: Object, default: null },
});
const emit = defineEmits(['close', 'saved']);

const deltaEur = ref('');
const error = ref('');
const submitting = ref(false);

watch(() => props.user, (u) => {
    if (u) {
        deltaEur.value = '';
        error.value = '';
        submitting.value = false;
    }
});

const deltaCents = computed(() => {
    const trimmed = (deltaEur.value || '').trim();
    if (trimmed === '' || trimmed === '-') return null;
    const v = parseFloat(trimmed);
    if (!Number.isFinite(v)) return null;
    return Math.round(v * 100);
});

const newBalanceCents = computed(() => {
    if (deltaCents.value === null || !props.user) return null;
    return props.user.credit_balance_cents + deltaCents.value;
});

const wouldGoNegative = computed(
    () => newBalanceCents.value !== null && newBalanceCents.value < 0
);

function preset(eur) {
    deltaEur.value = String(eur);
}

function zeroOut() {
    if (!props.user) return;
    deltaEur.value = String(-props.user.credit_balance_cents / 100);
}

async function save() {
    error.value = '';
    if (deltaCents.value === null) {
        error.value = 'Enter a number';
        return;
    }
    if (deltaCents.value === 0) {
        error.value = 'Delta must be non-zero';
        return;
    }
    if (wouldGoNegative.value) {
        error.value = 'Resulting balance would be negative';
        return;
    }
    submitting.value = true;
    try {
        const r = await api.post(`/api/admin/users/${props.user.id}/adjust-credit`, {
            delta_cents: deltaCents.value,
        });
        emit('saved', { user_id: props.user.id, new_balance_cents: r.credit_balance_cents });
        emit('close');
    } catch (e) {
        error.value = e.data?.error || e.message || 'Failed';
    } finally {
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
        v-if="user"
        class="fixed inset-0 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center z-50 p-4"
        @click.self="close"
    >
        <div class="bg-slate-900 border border-slate-800 rounded-xl shadow-2xl w-full max-w-md">
            <div class="px-6 py-5 border-b border-slate-800/60">
                <h2 class="text-base font-semibold tracking-tight">Adjust credit</h2>
                <p class="text-xs text-slate-500 mt-0.5">For <span class="text-slate-300">{{ user.username }}</span></p>
            </div>

            <div class="px-6 py-5 space-y-4">
                <div class="flex items-baseline justify-between">
                    <span class="text-xs uppercase tracking-widest text-slate-500">Current balance</span>
                    <span class="text-base font-mono font-medium tabular-nums">
                        {{ euros(user.credit_balance_cents) }}
                    </span>
                </div>

                <div>
                    <label class="block text-xs uppercase tracking-widest text-slate-500 mb-2">
                        Delta
                        <span class="text-[10px] text-slate-600 normal-case tracking-normal ml-1">positive adds, negative removes</span>
                    </label>
                    <input
                        v-model="deltaEur"
                        type="text"
                        inputmode="decimal"
                        placeholder="e.g. 5.00 or -2.50"
                        autofocus
                        class="w-full px-3 py-2 bg-slate-950 border border-slate-800 rounded-md text-slate-100 placeholder:text-slate-600 focus:border-emerald-500 focus:outline-none transition tabular-nums"
                    />
                </div>

                <div class="flex flex-wrap gap-2">
                    <button type="button" @click="preset(5)" class="px-3 py-1 bg-slate-800 hover:bg-slate-700 rounded-md text-xs transition">+€5</button>
                    <button type="button" @click="preset(10)" class="px-3 py-1 bg-slate-800 hover:bg-slate-700 rounded-md text-xs transition">+€10</button>
                    <button type="button" @click="preset(20)" class="px-3 py-1 bg-slate-800 hover:bg-slate-700 rounded-md text-xs transition">+€20</button>
                    <button type="button" @click="preset(50)" class="px-3 py-1 bg-slate-800 hover:bg-slate-700 rounded-md text-xs transition">+€50</button>
                    <button type="button" @click="preset(-5)" class="px-3 py-1 bg-slate-800 hover:bg-slate-700 rounded-md text-xs transition">−€5</button>
                    <button type="button" @click="zeroOut" class="px-3 py-1 bg-slate-800 hover:bg-slate-700 rounded-md text-xs transition">Zero out</button>
                </div>

                <div v-if="newBalanceCents !== null" class="flex items-baseline justify-between pt-3 border-t border-slate-800/60">
                    <span class="text-xs uppercase tracking-widest text-slate-500">New balance</span>
                    <span
                        class="text-base font-mono font-medium tabular-nums"
                        :class="wouldGoNegative ? 'text-rose-400' : 'text-emerald-400'"
                    >
                        {{ euros(newBalanceCents) }}
                    </span>
                </div>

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
                    @click="save"
                    :disabled="submitting || wouldGoNegative"
                    class="px-4 py-2 bg-emerald-500 hover:bg-emerald-400 text-emerald-950 disabled:bg-slate-800 disabled:text-slate-500 rounded-md font-medium text-sm transition"
                >
                    {{ submitting ? 'Saving…' : 'Save' }}
                </button>
            </div>
        </div>
    </div>
</template>
