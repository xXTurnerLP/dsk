<script setup>
import { ref, onMounted, onUnmounted } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import api from '../api.js';
import { useAuthStore } from '../stores/auth.js';
import AppHeader from '../components/AppHeader.vue';

const route = useRoute();
const router = useRouter();
const auth = useAuthStore();

const status = ref('checking');
const amountCents = ref(null);
const error = ref('');

let pollTimer = null;
let attempts = 0;
const MAX_ATTEMPTS = 20;

onMounted(() => {
    const sessionId = route.query.session_id;
    if (!sessionId) {
        status.value = 'missing';
        return;
    }
    poll(String(sessionId));
});

onUnmounted(() => {
    if (pollTimer) clearTimeout(pollTimer);
});

async function poll(sessionId) {
    attempts++;
    try {
        const r = await api.get(`/api/me/payments/by-session/${sessionId}`);
        if (r.status === 'completed') {
            await auth.fetchMe();
            amountCents.value = r.amount_cents;
            status.value = 'completed';
            return;
        }
        if (r.status === 'expired' || r.status === 'failed') {
            status.value = r.status;
            return;
        }
        if (attempts < MAX_ATTEMPTS) {
            pollTimer = setTimeout(() => poll(sessionId), 1500);
        } else {
            status.value = 'timeout';
        }
    } catch (e) {
        error.value = e.data?.error || e.message;
        status.value = 'failed';
    }
}

function euros(cents) {
    return (cents / 100).toLocaleString('en-IE', { style: 'currency', currency: 'EUR' });
}
</script>

<template>
    <main class="min-h-screen bg-slate-950 text-slate-100">
        <AppHeader />

        <div class="max-w-md mx-auto px-6 py-16">
            <div class="bg-slate-900/50 border border-slate-800/50 rounded-xl p-8">
                <div v-if="status === 'checking'" class="text-center">
                    <div class="w-12 h-12 rounded-full border-2 border-emerald-500/30 border-t-emerald-400 animate-spin mx-auto mb-5"></div>
                    <p class="text-base font-medium mb-1">Confirming your payment…</p>
                    <p class="text-sm text-slate-500">Usually takes a few seconds.</p>
                </div>

                <div v-else-if="status === 'completed'" class="text-center">
                    <div class="w-12 h-12 rounded-full bg-emerald-500 flex items-center justify-center mx-auto mb-5 text-emerald-950 text-xl font-bold">
                        ✓
                    </div>
                    <p class="text-xs uppercase tracking-widest text-slate-500 mb-2">Payment confirmed</p>
                    <p class="text-2xl font-mono font-semibold tabular-nums mb-1">
                        +{{ euros(amountCents) }}
                    </p>
                    <p class="text-sm text-slate-400 mb-6">
                        New balance:
                        <span class="font-mono tabular-nums text-slate-200">
                            {{ auth.user ? euros(auth.user.credit_balance_cents) : '—' }}
                        </span>
                    </p>
                    <button
                        @click="router.replace('/')"
                        class="w-full py-2.5 bg-emerald-500 hover:bg-emerald-400 text-emerald-950 rounded-md font-medium transition"
                    >
                        Back to dashboard
                    </button>
                </div>

                <div v-else-if="status === 'timeout'" class="text-center">
                    <p class="text-base font-medium text-amber-400 mb-2">Still processing</p>
                    <p class="text-sm text-slate-400 mb-5">
                        Your payment is taking longer than usual. Once it clears, the credit will appear automatically — you can leave this page.
                    </p>
                    <button
                        @click="router.replace('/')"
                        class="w-full py-2.5 bg-slate-800 hover:bg-slate-700 text-slate-200 rounded-md font-medium transition"
                    >
                        Back to dashboard
                    </button>
                </div>

                <div v-else class="text-center">
                    <p class="text-base font-medium text-rose-400 mb-2">
                        Payment {{ status === 'missing' ? 'not found' : status }}
                    </p>
                    <p class="text-sm text-slate-400 mb-5">
                        {{ error || 'Something went wrong with this payment.' }}
                    </p>
                    <button
                        @click="router.replace('/')"
                        class="w-full py-2.5 bg-slate-800 hover:bg-slate-700 text-slate-200 rounded-md font-medium transition"
                    >
                        Back to dashboard
                    </button>
                </div>
            </div>
        </div>
    </main>
</template>
