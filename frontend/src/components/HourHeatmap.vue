<script setup>
import { computed } from 'vue';

const props = defineProps({
    hours: { type: Array, required: true },
});

const total = computed(() => props.hours.reduce((a, b) => a + b, 0));
const max = computed(() => Math.max(1, ...props.hours));

function barHeight(count) {
    if (count === 0) return 2;
    return Math.max(8, (count / max.value) * 100);
}

function barOpacity(count) {
    if (count === 0) return 0.1;
    return 0.35 + 0.65 * (count / max.value);
}

function tooltip(hour, count) {
    const next = (hour + 1) % 24;
    const pad = (n) => String(n).padStart(2, '0');
    return `${pad(hour)}:00–${pad(next)}:00 · ${count} ${count === 1 ? 'tap' : 'taps'}`;
}
</script>

<template>
    <div class="bg-slate-900/50 border border-slate-800/50 rounded-xl p-6">
        <div class="flex items-baseline justify-between mb-5">
            <p class="text-xs uppercase tracking-widest text-slate-500 font-medium">When you park</p>
            <span class="text-xs text-slate-500 tabular-nums">
                {{ total }} {{ total === 1 ? 'tap' : 'taps' }}
            </span>
        </div>

        <div v-if="total === 0" class="text-sm text-slate-500 py-4">
            Your hourly distribution will appear here once you start parking.
        </div>

        <template v-else>
            <div class="flex items-end gap-1 h-20">
                <div
                    v-for="(count, hour) in hours"
                    :key="hour"
                    class="flex-1 bg-emerald-400 rounded-sm transition-all"
                    :style="{
                        height: `${barHeight(count)}%`,
                        opacity: barOpacity(count),
                    }"
                    :title="tooltip(hour, count)"
                ></div>
            </div>
            <div class="flex justify-between text-[10px] text-slate-600 mt-3 px-0.5">
                <span>00</span>
                <span>06</span>
                <span>12</span>
                <span>18</span>
                <span>23</span>
            </div>
        </template>
    </div>
</template>
