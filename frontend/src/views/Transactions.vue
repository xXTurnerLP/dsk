<script setup>
import { onMounted, onUnmounted } from 'vue';
import { useTransactionsStore } from '../stores/transactions.js';
import AppHeader from '../components/AppHeader.vue';

const txs = useTransactionsStore();

onMounted(() => {
    txs.refresh();
    txs.startListeningToWs();
});

onUnmounted(() => {
    txs.stopListeningToWs();
});

function eurDelta(cents) {
    const sign = cents >= 0 ? '+' : '−';
    const abs = Math.abs(cents) / 100;
    return `${sign}${abs.toLocaleString('en-IE', { style: 'currency', currency: 'EUR' })}`;
}

function eurAbs(cents) {
    return (cents / 100).toLocaleString('en-IE', { style: 'currency', currency: 'EUR' });
}

function formatTime(iso) {
    return new Date(iso).toLocaleString('en-IE', {
        year: 'numeric', month: 'short', day: 'numeric',
        hour: '2-digit', minute: '2-digit',
    });
}

function durationOf(t) {
    if (!t.session_entered_at || !t.session_exited_at) return '';
    const ms = new Date(t.session_exited_at).getTime() - new Date(t.session_entered_at).getTime();
    const minutes = Math.floor(ms / 60000);
    if (minutes < 60) return `${minutes}m`;
    const h = Math.floor(minutes / 60);
    const m = minutes % 60;
    return m === 0 ? `${h}h` : `${h}h ${String(m).padStart(2, '0')}m`;
}
</script>

<template>
    <main class="min-h-screen bg-slate-950 text-slate-100">
        <AppHeader />

        <div class="max-w-5xl mx-auto px-6 py-10 space-y-6">
            <div>
                <p class="text-xs uppercase tracking-widest text-slate-500 mb-2">Activity</p>
                <h1 class="text-2xl font-semibold tracking-tight">Transaction history</h1>
            </div>

            <p v-if="txs.loading" class="text-sm text-slate-500">Loading…</p>
            <p v-else-if="txs.error" class="text-sm text-rose-400">{{ txs.error }}</p>

            <div
                v-else-if="txs.items.length === 0"
                class="bg-slate-900/50 border border-slate-800/50 rounded-xl p-8 text-center"
            >
                <p class="text-sm text-slate-400 mb-1">No transactions yet</p>
                <p class="text-xs text-slate-600">Recharges and parking sessions will appear here.</p>
            </div>

            <div v-else class="bg-slate-900/50 border border-slate-800/50 rounded-xl overflow-hidden">
                <table class="w-full">
                    <thead>
                        <tr class="border-b border-slate-800/50">
                            <th class="text-left px-6 py-3 text-[10px] uppercase tracking-widest text-slate-500 font-medium">When</th>
                            <th class="text-left px-6 py-3 text-[10px] uppercase tracking-widest text-slate-500 font-medium">Description</th>
                            <th class="text-right px-6 py-3 text-[10px] uppercase tracking-widest text-slate-500 font-medium">Amount</th>
                            <th class="text-right px-6 py-3 text-[10px] uppercase tracking-widest text-slate-500 font-medium">Balance after</th>
                        </tr>
                    </thead>
                    <tbody>
                        <tr
                            v-for="t in txs.items"
                            :key="t.id"
                            class="border-b border-slate-800/30 last:border-b-0"
                        >
                            <td class="px-6 py-3.5 text-sm text-slate-400 whitespace-nowrap">
                                {{ formatTime(t.created_at) }}
                            </td>
                            <td class="px-6 py-3.5 text-sm">
                                <span v-if="t.reason === 'recharge'">Stripe recharge</span>
                                <span v-else>
                                    Parking
                                    <span v-if="t.parking_name" class="text-slate-500"> · {{ t.parking_name }}</span>
                                    <span v-if="durationOf(t)" class="text-slate-600"> · {{ durationOf(t) }}</span>
                                </span>
                            </td>
                            <td
                                class="px-6 py-3.5 text-sm text-right font-mono tabular-nums"
                                :class="t.delta_cents >= 0 ? 'text-emerald-400' : 'text-slate-300'"
                            >
                                {{ eurDelta(t.delta_cents) }}
                            </td>
                            <td class="px-6 py-3.5 text-sm text-right font-mono tabular-nums text-slate-400">
                                {{ eurAbs(t.balance_after_cents) }}
                            </td>
                        </tr>
                    </tbody>
                </table>
            </div>
        </div>
    </main>
</template>
