<script setup>
import { onMounted, ref } from 'vue';
import { useUsersStore } from '../../stores/users.js';
import AppHeader from '../../components/AppHeader.vue';
import AdjustCreditModal from '../../components/AdjustCreditModal.vue';

const users = useUsersStore();
const editingUser = ref(null);

onMounted(() => users.refresh());

function onSaved({ user_id, new_balance_cents }) {
    const u = users.items.find((u) => u.id === user_id);
    if (u) u.credit_balance_cents = new_balance_cents;
}

function euros(cents) {
    return (cents / 100).toLocaleString('en-IE', { style: 'currency', currency: 'EUR' });
}

function formatDate(iso) {
    return new Date(iso).toLocaleDateString('en-IE', { year: 'numeric', month: 'short', day: 'numeric' });
}
</script>

<template>
    <main class="min-h-screen bg-slate-950 text-slate-100">
        <AppHeader />

        <div class="max-w-6xl mx-auto px-6 py-10 space-y-6">
            <div>
                <p class="text-xs uppercase tracking-widest text-slate-500 mb-2">Admin</p>
                <h1 class="text-2xl font-semibold tracking-tight">Users</h1>
            </div>

            <p v-if="users.loading" class="text-sm text-slate-500">Loading…</p>
            <p v-else-if="users.error" class="text-sm text-rose-400">{{ users.error }}</p>

            <div v-else class="bg-slate-900/50 border border-slate-800/50 rounded-xl overflow-hidden">
                <table class="w-full">
                    <thead>
                        <tr class="border-b border-slate-800/50">
                            <th class="text-left px-6 py-3 text-[10px] uppercase tracking-widest text-slate-500 font-medium">Username</th>
                            <th class="text-left px-6 py-3 text-[10px] uppercase tracking-widest text-slate-500 font-medium">Role</th>
                            <th class="text-right px-6 py-3 text-[10px] uppercase tracking-widest text-slate-500 font-medium">Credit</th>
                            <th class="text-left px-6 py-3 text-[10px] uppercase tracking-widest text-slate-500 font-medium pl-8">Joined</th>
                            <th class="px-6 py-3"></th>
                        </tr>
                    </thead>
                    <tbody>
                        <tr
                            v-for="u in users.items"
                            :key="u.id"
                            class="border-b border-slate-800/30 last:border-b-0"
                        >
                            <td class="px-6 py-3.5 text-sm font-medium">{{ u.username }}</td>
                            <td class="px-6 py-3.5">
                                <span class="text-[10px] uppercase tracking-wider text-slate-500">
                                    {{ u.role }}
                                </span>
                            </td>
                            <td class="px-6 py-3.5 text-sm text-right font-mono tabular-nums">
                                {{ euros(u.credit_balance_cents) }}
                            </td>
                            <td class="px-6 py-3.5 pl-8 text-sm text-slate-500">
                                {{ formatDate(u.created_at) }}
                            </td>
                            <td class="px-6 py-3.5 text-right whitespace-nowrap">
                                <button
                                    v-if="u.role === 'user'"
                                    @click="editingUser = u"
                                    class="text-sm text-slate-400 hover:text-slate-100 transition"
                                >
                                    Adjust credit
                                </button>
                            </td>
                        </tr>
                    </tbody>
                </table>
            </div>
        </div>

        <AdjustCreditModal
            :user="editingUser"
            @close="editingUser = null"
            @saved="onSaved"
        />
    </main>
</template>
