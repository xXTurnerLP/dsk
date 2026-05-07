<script setup>
import { ref, computed, onMounted, onUnmounted } from 'vue';

const props = defineProps({
    session: { type: Object, required: true },
});

const now = ref(Date.now());
let interval = null;

onMounted(() => {
    interval = setInterval(() => { now.value = Date.now(); }, 1000);
});

onUnmounted(() => {
    if (interval) clearInterval(interval);
});

const elapsedSeconds = computed(() => {
    const entered = new Date(props.session.entered_at).getTime();
    return Math.max(0, Math.floor((now.value - entered) / 1000));
});

const elapsedFormatted = computed(() => {
    const s = elapsedSeconds.value;
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const sec = s % 60;
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
});

const amountDueCents = computed(() => {
    return Math.floor(elapsedSeconds.value * props.session.price_per_hour_cents / 3600);
});

function euros(cents) {
    return (cents / 100).toLocaleString('en-IE', { style: 'currency', currency: 'EUR' });
}
</script>

<template>
    <div class="bg-slate-900/50 border border-emerald-900/40 rounded-xl p-6">
        <div class="flex items-center gap-2 mb-4">
            <span class="relative flex h-2 w-2">
                <span class="absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75 animate-ping"></span>
                <span class="relative inline-flex rounded-full h-2 w-2 bg-emerald-400"></span>
            </span>
            <p class="text-xs uppercase tracking-widest text-emerald-400/90 font-medium">Currently parked</p>
        </div>

        <h2 class="text-lg font-semibold mb-6">{{ session.parking_name }}</h2>

        <div class="grid grid-cols-2 gap-8">
            <div>
                <p class="text-[10px] uppercase tracking-widest text-slate-500 mb-2">Time</p>
                <p class="text-3xl font-mono font-semibold tabular-nums">
                    {{ elapsedFormatted }}
                </p>
            </div>
            <div>
                <p class="text-[10px] uppercase tracking-widest text-slate-500 mb-2">Cost so far</p>
                <p class="text-3xl font-mono font-semibold tabular-nums">
                    {{ euros(amountDueCents) }}
                </p>
            </div>
        </div>

        <p class="text-xs text-slate-500 mt-6">
            Entered {{ new Date(session.entered_at).toLocaleString('en-IE', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) }}
            · Rate {{ euros(session.price_per_hour_cents) }}/hr
            · Tap your card on the reader to leave
        </p>
    </div>
</template>
