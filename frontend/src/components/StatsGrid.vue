<script setup>
defineProps({
    stats: { type: Object, required: true },
});

function formatDuration(seconds) {
    if (!seconds || seconds < 0) return '—';
    if (seconds < 60) return `${Math.floor(seconds)}s`;
    if (seconds < 3600) return `${Math.floor(seconds / 60)}m`;
    if (seconds < 86400) {
        const h = Math.floor(seconds / 3600);
        const m = Math.floor((seconds % 3600) / 60);
        return m === 0 ? `${h}h` : `${h}h ${String(m).padStart(2, '0')}m`;
    }
    const d = Math.floor(seconds / 86400);
    const h = Math.floor((seconds % 86400) / 3600);
    return h === 0 ? `${d}d` : `${d}d ${h}h`;
}

function euros(cents) {
    return (cents / 100).toLocaleString('en-IE', { style: 'currency', currency: 'EUR' });
}
</script>

<template>
    <!-- gap-px + container bg gives 1px hairline dividers between cells -->
    <div class="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-px bg-slate-800/50 border border-slate-800/50 rounded-xl overflow-hidden">
        <div class="bg-slate-900 px-5 py-4">
            <p class="text-[10px] uppercase tracking-widest text-slate-500 mb-2">Total parked</p>
            <p class="text-base font-mono font-medium tabular-nums">
                {{ formatDuration(stats.total_seconds_parked) }}
            </p>
        </div>

        <div class="bg-slate-900 px-5 py-4">
            <p class="text-[10px] uppercase tracking-widest text-slate-500 mb-2">Total spent</p>
            <p class="text-base font-mono font-medium tabular-nums">
                {{ euros(stats.total_spent_cents) }}
            </p>
        </div>

        <div class="bg-slate-900 px-5 py-4">
            <p class="text-[10px] uppercase tracking-widest text-slate-500 mb-2">Sessions</p>
            <p class="text-base font-mono font-medium tabular-nums">
                {{ stats.completed_session_count }}
            </p>
        </div>

        <div class="bg-slate-900 px-5 py-4">
            <p class="text-[10px] uppercase tracking-widest text-slate-500 mb-2">Longest stay</p>
            <p class="text-base font-mono font-medium tabular-nums">
                {{ formatDuration(stats.longest_session_seconds) }}
            </p>
        </div>

        <div class="bg-slate-900 px-5 py-4">
            <p class="text-[10px] uppercase tracking-widest text-slate-500 mb-2">Avg. stay</p>
            <p class="text-base font-mono font-medium tabular-nums">
                {{ formatDuration(stats.average_session_seconds) }}
            </p>
        </div>

        <div class="bg-slate-900 px-5 py-4">
            <p class="text-[10px] uppercase tracking-widest text-slate-500 mb-2">Top parking</p>
            <p class="text-base font-medium truncate" :title="stats.most_used_parking?.name">
                {{ stats.most_used_parking ? stats.most_used_parking.name : '—' }}
            </p>
            <p v-if="stats.most_used_parking" class="text-xs text-slate-500 mt-0.5">
                {{ stats.most_used_parking.visits }} visit{{ stats.most_used_parking.visits === 1 ? '' : 's' }}
            </p>
        </div>
    </div>
</template>
