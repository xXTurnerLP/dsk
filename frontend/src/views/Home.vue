<script setup>
import { onMounted, onUnmounted, ref } from 'vue';
import { useAuthStore } from '../stores/auth.js';
import { useMeStore } from '../stores/me.js';
import { useStatsStore } from '../stores/stats.js';
import AppHeader from '../components/AppHeader.vue';
import ActiveSessionCard from '../components/ActiveSessionCard.vue';
import RechargeModal from '../components/RechargeModal.vue';
import StatsGrid from '../components/StatsGrid.vue';
import HourHeatmap from '../components/HourHeatmap.vue';
import ActivityChart from '../components/ActivityChart.vue';
import RecentSessions from '../components/RecentSessions.vue';

const auth = useAuthStore();
const me = useMeStore();
const stats = useStatsStore();

const rechargeOpen = ref(false);

onMounted(async () => {
    if (!auth.isAdmin) {
        await Promise.all([me.refresh(), stats.refresh()]);
        me.startListeningToWs();
        stats.startListeningToWs();
    }
});

onUnmounted(() => {
    me.stopListeningToWs();
    stats.stopListeningToWs();
});

function euros(cents) {
    return (cents / 100).toLocaleString('en-IE', { style: 'currency', currency: 'EUR' });
}
</script>

<template>
    <main class="min-h-screen bg-slate-950 text-slate-100">
        <AppHeader />

        <div class="max-w-5xl mx-auto px-6 py-10 space-y-10">
            <h1 class="text-2xl font-semibold tracking-tight">
                Welcome, <span class="text-slate-300">{{ auth.user.username }}</span>
            </h1>

            <!-- Admin home -->
            <section v-if="auth.isAdmin" class="space-y-4">
                <p class="text-xs uppercase tracking-widest text-slate-500">Admin tools</p>
                <div class="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <RouterLink
                        to="/admin/parkings"
                        class="group block p-6 bg-slate-900/50 border border-slate-800/50 rounded-xl hover:bg-slate-900 hover:border-slate-700 transition"
                    >
                        <p class="text-xs uppercase tracking-widest text-slate-500 mb-2">Manage</p>
                        <p class="text-base font-medium group-hover:text-emerald-400 transition">
                            Parkings
                            <span class="ml-1 inline-block transition group-hover:translate-x-0.5">→</span>
                        </p>
                    </RouterLink>
                    <RouterLink
                        to="/admin/tags"
                        class="group block p-6 bg-slate-900/50 border border-slate-800/50 rounded-xl hover:bg-slate-900 hover:border-slate-700 transition"
                    >
                        <p class="text-xs uppercase tracking-widest text-slate-500 mb-2">Manage</p>
                        <p class="text-base font-medium group-hover:text-emerald-400 transition">
                            RFID tags
                            <span class="ml-1 inline-block transition group-hover:translate-x-0.5">→</span>
                        </p>
                    </RouterLink>
                    <RouterLink
                        to="/admin/users"
                        class="group block p-6 bg-slate-900/50 border border-slate-800/50 rounded-xl hover:bg-slate-900 hover:border-slate-700 transition"
                    >
                        <p class="text-xs uppercase tracking-widest text-slate-500 mb-2">Manage</p>
                        <p class="text-base font-medium group-hover:text-emerald-400 transition">
                            Users
                            <span class="ml-1 inline-block transition group-hover:translate-x-0.5">→</span>
                        </p>
                    </RouterLink>
                </div>
            </section>

            <!-- User dashboard -->
            <template v-else>
                <!-- Exit-denied banner -->
                <div
                    v-if="me.lastExitDenied"
                    class="bg-rose-950/30 border border-rose-900/40 rounded-xl p-5"
                >
                    <p class="text-sm font-medium text-rose-300 mb-1.5">
                        Couldn't leave {{ me.lastExitDenied.parking_name }}
                    </p>
                    <p class="text-sm text-slate-300 mb-4">
                        You owe {{ euros(me.lastExitDenied.amount_due_cents) }}, balance is
                        {{ euros(me.lastExitDenied.balance_cents) }}. Top up at least
                        {{ euros(me.lastExitDenied.amount_due_cents - me.lastExitDenied.balance_cents) }}.
                    </p>
                    <div class="flex gap-3">
                        <button
                            @click="rechargeOpen = true"
                            class="px-3.5 py-1.5 bg-emerald-500 hover:bg-emerald-400 text-emerald-950 rounded-md text-sm font-medium transition"
                        >
                            Recharge
                        </button>
                        <button
                            @click="me.dismissExitDenied()"
                            class="text-sm text-slate-400 hover:text-slate-200 transition"
                        >
                            Dismiss
                        </button>
                    </div>
                </div>

                <!-- Active session OR not-parked -->
                <ActiveSessionCard
                    v-if="me.activeSession"
                    :session="me.activeSession"
                />
                <div
                    v-else
                    class="bg-slate-900/50 border border-slate-800/50 rounded-xl p-6"
                >
                    <p class="text-sm text-slate-300 mb-1">Not currently parked</p>
                    <p class="text-sm text-slate-500">
                        Tap your assigned RFID card on a parking's reader to start a session.
                    </p>
                </div>

                <!-- Balance + Recharge -->
                <div class="bg-slate-900/50 border border-slate-800/50 rounded-xl p-6 flex items-center justify-between">
                    <div>
                        <p class="text-xs uppercase tracking-widest text-slate-500 mb-2">Credit balance</p>
                        <p class="text-3xl font-mono font-semibold tabular-nums">
                            {{ euros(auth.user.credit_balance_cents) }}
                        </p>
                    </div>
                    <button
                        @click="rechargeOpen = true"
                        class="px-5 py-2.5 bg-emerald-500 hover:bg-emerald-400 text-emerald-950 rounded-md font-medium transition"
                    >
                        Recharge
                    </button>
                </div>

                <!-- Stats -->
                <section v-if="stats.stats" class="space-y-4">
                    <p class="text-xs uppercase tracking-widest text-slate-500">Lifetime stats</p>

                    <StatsGrid :stats="stats.stats" />

                    <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
                        <HourHeatmap :hours="stats.stats.hour_distribution" />
                        <ActivityChart :daily="stats.stats.sessions_per_day" />
                    </div>

                    <RecentSessions :sessions="stats.recentSessions" />
                </section>
            </template>
        </div>

        <RechargeModal :open="rechargeOpen" @close="rechargeOpen = false" />
    </main>
</template>
