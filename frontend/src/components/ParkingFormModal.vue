<script setup>
import { ref, computed, watch } from 'vue';

const props = defineProps({
    open: { type: Boolean, required: true },
    initial: { type: Object, default: null },
    claimToken: { type: String, default: null },
    error: { type: String, default: '' },
    submitting: { type: Boolean, default: false },
});
const emit = defineEmits(['close', 'submit']);

const TOKEN_RE = /^[A-Za-z0-9_-]{1,64}$/;

const name = ref('');
const capacity = ref(5);
const priceEuros = ref('4.00');
const tokenField = ref('');
const localError = ref('');

const isEdit = computed(() => props.initial !== null);
const isClaim = computed(() => props.claimToken !== null);
const isFreshCreate = computed(() => !isEdit.value && !isClaim.value);
const title = computed(() =>
    isEdit.value ? 'Edit parking' : isClaim.value ? 'Claim device' : 'New parking'
);
const tokenHint = computed(() =>
    isEdit.value ? 'read-only' :
    isClaim.value ? 'from claimed device' :
    'editable'
);

function suggestToken() {
    const num = Math.floor(1000 + Math.random() * 9000);
    return `device-${num}`;
}

watch(
    () => props.open,
    (open) => {
        if (!open) return;
        if (isEdit.value) {
            name.value = props.initial.name;
            capacity.value = props.initial.capacity;
            priceEuros.value = (props.initial.price_per_hour_cents / 100).toFixed(2);
            tokenField.value = props.initial.device_token;
        } else {
            name.value = '';
            capacity.value = 5;
            priceEuros.value = '4.00';
            tokenField.value = props.claimToken || suggestToken();
        }
        localError.value = '';
    },
    { immediate: true }
);

function regenerateToken() {
    if (isFreshCreate.value) tokenField.value = suggestToken();
}

function onSubmit() {
    localError.value = '';
    const cents = Math.round(parseFloat(priceEuros.value) * 100);
    if (!Number.isFinite(cents) || cents < 0) {
        localError.value = 'Price must be a number ≥ 0';
        return;
    }
    if (!Number.isInteger(Number(capacity.value)) || Number(capacity.value) <= 0) {
        localError.value = 'Capacity must be a positive integer';
        return;
    }
    if (!name.value.trim()) {
        localError.value = 'Name is required';
        return;
    }
    if (!isEdit.value && !TOKEN_RE.test(tokenField.value.trim())) {
        localError.value = 'Token must be 1–64 chars: letters, digits, dashes, underscores';
        return;
    }

    const payload = {
        name: name.value.trim(),
        capacity: Number(capacity.value),
        price_per_hour_cents: cents,
    };
    if (!isEdit.value) {
        payload.device_token = tokenField.value.trim();
    }

    emit('submit', isEdit.value ? { id: props.initial.id, payload } : { payload });
}

function close() {
    if (!props.submitting) emit('close');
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
                <h2 class="text-base font-semibold tracking-tight">{{ title }}</h2>
            </div>

            <form @submit.prevent="onSubmit" class="px-6 py-5 space-y-4">
                <div>
                    <label class="block text-xs uppercase tracking-widest text-slate-500 mb-2">Name</label>
                    <input
                        v-model="name"
                        autofocus
                        required
                        class="w-full px-3 py-2 bg-slate-950 border border-slate-800 rounded-md text-slate-100 placeholder:text-slate-600 focus:border-emerald-500 focus:outline-none transition"
                    />
                </div>

                <div class="grid grid-cols-2 gap-3">
                    <div>
                        <label class="block text-xs uppercase tracking-widest text-slate-500 mb-2">Capacity</label>
                        <input
                            v-model.number="capacity"
                            type="number"
                            min="1"
                            required
                            class="w-full px-3 py-2 bg-slate-950 border border-slate-800 rounded-md text-slate-100 focus:border-emerald-500 focus:outline-none transition tabular-nums"
                        />
                    </div>
                    <div>
                        <label class="block text-xs uppercase tracking-widest text-slate-500 mb-2">€/hour</label>
                        <input
                            v-model="priceEuros"
                            type="number"
                            step="0.01"
                            min="0"
                            required
                            class="w-full px-3 py-2 bg-slate-950 border border-slate-800 rounded-md text-slate-100 focus:border-emerald-500 focus:outline-none transition tabular-nums"
                        />
                    </div>
                </div>

                <div>
                    <div class="flex items-baseline justify-between mb-2">
                        <label class="block text-xs uppercase tracking-widest text-slate-500">Device token</label>
                        <span class="text-[10px] text-slate-600">{{ tokenHint }}</span>
                    </div>
                    <div class="flex gap-2">
                        <input
                            v-model="tokenField"
                            :readonly="!isFreshCreate"
                            :pattern="isFreshCreate ? '[A-Za-z0-9_\\-]{1,64}' : null"
                            :required="isFreshCreate"
                            class="flex-1 px-3 py-2 border rounded-md font-mono text-sm focus:outline-none transition"
                            :class="isFreshCreate
                                ? 'bg-slate-950 border-slate-800 text-slate-100 focus:border-emerald-500'
                                : 'bg-slate-950 border-slate-800 text-slate-500'"
                        />
                        <button
                            v-if="isFreshCreate"
                            type="button"
                            @click="regenerateToken"
                            title="Generate a new random token"
                            class="px-3 bg-slate-800 hover:bg-slate-700 rounded-md text-sm transition"
                        >
                            ↻
                        </button>
                    </div>
                </div>

                <p v-if="localError || error" class="text-sm text-rose-400">
                    {{ localError || error }}
                </p>
            </form>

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
                    @click="onSubmit"
                    :disabled="submitting"
                    class="px-4 py-2 bg-emerald-500 hover:bg-emerald-400 text-emerald-950 disabled:bg-slate-800 disabled:text-slate-500 rounded-md font-medium text-sm transition"
                >
                    {{ submitting ? 'Saving…' : isEdit ? 'Save' : 'Create' }}
                </button>
            </div>
        </div>
    </div>
</template>
