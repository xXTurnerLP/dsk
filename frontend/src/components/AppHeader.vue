<script setup>
import { useRouter, RouterLink } from 'vue-router';
import { useAuthStore } from '../stores/auth.js';
import { useWsStore } from '../stores/ws.js';

const auth = useAuthStore();
const ws = useWsStore();
const router = useRouter();

async function logout() {
    await auth.logout();
    router.replace({ name: 'login' });
}
</script>

<template>
    <header class="border-b border-slate-800/60 bg-slate-950/80 backdrop-blur-sm sticky top-0 z-30">
        <div class="max-w-6xl mx-auto px-6 h-14 flex items-center justify-between">
            <RouterLink to="/" class="text-sm font-semibold tracking-tight">
                Parking
            </RouterLink>

            <nav class="flex items-center gap-6">
                <template v-if="auth.isAdmin">
                    <RouterLink
                        to="/admin/parkings"
                        class="text-sm text-slate-400 hover:text-slate-100 transition"
                        active-class="!text-slate-100"
                    >
                        Parkings
                    </RouterLink>
                    <RouterLink
                        to="/admin/tags"
                        class="text-sm text-slate-400 hover:text-slate-100 transition"
                        active-class="!text-slate-100"
                    >
                        Tags
                    </RouterLink>
                    <RouterLink
                        to="/admin/users"
                        class="text-sm text-slate-400 hover:text-slate-100 transition"
                        active-class="!text-slate-100"
                    >
                        Users
                    </RouterLink>
                </template>
                <RouterLink
                    v-else
                    to="/transactions"
                    class="text-sm text-slate-400 hover:text-slate-100 transition"
                    active-class="!text-slate-100"
                >
                    Transactions
                </RouterLink>
            </nav>

            <div class="flex items-center gap-4">
                <span
                    v-if="!ws.connected"
                    class="text-xs text-amber-400/80 font-medium"
                    title="Live updates disconnected"
                >
                    reconnecting…
                </span>
                <span class="text-sm text-slate-300">
                    {{ auth.user.username }}
                    <span class="ml-1.5 text-[10px] uppercase tracking-wider text-slate-500">
                        {{ auth.user.role }}
                    </span>
                </span>
                <button
                    @click="logout"
                    class="text-sm text-slate-500 hover:text-slate-200 transition"
                >
                    Sign out
                </button>
            </div>
        </div>
    </header>
</template>
