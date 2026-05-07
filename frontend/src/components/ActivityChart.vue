<script setup>
import { computed } from 'vue';

const props = defineProps({
    daily: { type: Object, required: true },
});

const days = computed(() => {
    const out = [];
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    for (let i = 29; i >= 0; i--) {
        const d = new Date(today);
        d.setDate(d.getDate() - i);
        const key = d.toISOString().slice(0, 10);
        out.push({ key, count: props.daily[key] || 0, date: d });
    }
    return out;
});

const total = computed(() => days.value.reduce((s, d) => s + d.count, 0));
const max = computed(() => Math.max(1, ...days.value.map((d) => d.count)));

function barHeight(count) {
    if (count === 0) return 2;
    return Math.max(10, (count / max.value) * 100);
}

function barOpacity(count) {
    if (count === 0) return 0.08;
    return 0.35 + 0.65 * (count / max.value);
}

function tooltip(d) {
    return `${d.date.toLocaleDateString()} · ${d.count} session${d.count === 1 ? '' : 's'}`;
}

function formatDate(d) {
    return d.toLocaleDateString('en-IE', { day: 'numeric', month: 'short' });
}
</script>

<template>
    <div class="bg-slate-900/50 border border-slate-800/50 rounded-xl p-6">
        <div class="flex items-baseline justify-between mb-5">
            <p class="text-xs uppercase tracking-widest text-slate-500 font-medium">Last 30 days</p>
            <span class="text-xs text-slate-500 tabular-nums">
                {{ total }} session{{ total === 1 ? '' : 's' }}
            </span>
        </div>

        <div v-if="total === 0" class="text-sm text-slate-500 py-4">
            No activity in the last 30 days.
        </div>

        <template v-else>
            <div class="flex items-end gap-0.5 h-20">
                <div
                    v-for="d in days"
                    :key="d.key"
                    class="flex-1 bg-emerald-400 rounded-sm transition-all"
                    :style="{ height: `${barHeight(d.count)}%`, opacity: barOpacity(d.count) }"
                    :title="tooltip(d)"
                ></div>
            </div>
            <div class="flex justify-between text-[10px] text-slate-600 mt-3 px-0.5">
                <span>{{ formatDate(days[0].date) }}</span>
                <span>{{ formatDate(days[days.length - 1].date) }}</span>
            </div>
        </template>
    </div>
</template>
