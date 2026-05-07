<script setup>
defineProps({
    sessions: { type: Array, required: true },
});

function formatTime(iso) {
    return new Date(iso).toLocaleString('en-IE', {
        day: 'numeric', month: 'short',
        hour: '2-digit', minute: '2-digit',
    });
}

function formatDuration(seconds) {
    if (seconds < 60) return `${Math.floor(seconds)}s`;
    if (seconds < 3600) return `${Math.floor(seconds / 60)}m`;
    const h = Math.floor(seconds / 3600);
    const m = Math.floor((seconds % 3600) / 60);
    return m === 0 ? `${h}h` : `${h}h ${String(m).padStart(2, '0')}m`;
}

function durationOf(s) {
    if (!s.exited_at) return null;
    return (new Date(s.exited_at).getTime() - new Date(s.entered_at).getTime()) / 1000;
}

function euros(cents) {
    return (cents / 100).toLocaleString('en-IE', { style: 'currency', currency: 'EUR' });
}
</script>

<template>
    <div class="bg-slate-900/50 border border-slate-800/50 rounded-xl overflow-hidden">
        <div class="px-6 py-4 border-b border-slate-800/50">
            <p class="text-xs uppercase tracking-widest text-slate-500 font-medium">Recent stays</p>
        </div>

        <p v-if="sessions.length === 0" class="text-sm text-slate-500 px-6 py-8">
            No stays yet. Your parking history will appear here.
        </p>

        <table v-else class="w-full">
            <thead>
                <tr class="border-b border-slate-800/50">
                    <th class="text-left px-6 py-3 text-[10px] uppercase tracking-widest text-slate-500 font-medium">When</th>
                    <th class="text-left px-6 py-3 text-[10px] uppercase tracking-widest text-slate-500 font-medium">Parking</th>
                    <th class="text-right px-6 py-3 text-[10px] uppercase tracking-widest text-slate-500 font-medium">Duration</th>
                    <th class="text-right px-6 py-3 text-[10px] uppercase tracking-widest text-slate-500 font-medium">Paid</th>
                </tr>
            </thead>
            <tbody>
                <tr
                    v-for="s in sessions"
                    :key="s.id"
                    class="border-b border-slate-800/30 last:border-b-0"
                >
                    <td class="px-6 py-3.5 text-sm text-slate-300 whitespace-nowrap">{{ formatTime(s.entered_at) }}</td>
                    <td class="px-6 py-3.5 text-sm">{{ s.parking_name }}</td>
                    <td class="px-6 py-3.5 text-sm text-right tabular-nums">
                        <span v-if="s.exited_at" class="text-slate-300">{{ formatDuration(durationOf(s)) }}</span>
                        <span v-else class="text-emerald-400">live</span>
                    </td>
                    <td class="px-6 py-3.5 text-sm text-right tabular-nums">
                        <span v-if="s.exited_at" class="text-slate-300">{{ euros(s.paid_amount_cents) }}</span>
                        <span v-else class="text-slate-600">—</span>
                    </td>
                </tr>
            </tbody>
        </table>
    </div>
</template>
