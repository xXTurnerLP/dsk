<script setup>
import { useRouter } from 'vue-router';
import AppHeader from '../components/AppHeader.vue';

const router = useRouter();
</script>

<template>
    <main class="min-h-screen bg-slate-950 text-slate-100">
        <AppHeader />

        <div class="max-w-md mx-auto px-6 py-16">
            <div class="bg-slate-900/50 border border-slate-800/50 rounded-xl p-8 text-center">
                <p class="text-base font-medium mb-2">Recharge cancelled</p>
                <p class="text-sm text-slate-400 mb-6">No charge was made. You can try again any time.</p>
                <button
                    @click="router.replace('/')"
                    class="w-full py-2.5 bg-slate-800 hover:bg-slate-700 text-slate-200 rounded-md font-medium transition"
                >
                    Back to dashboard
                </button>
            </div>
        </div>
    </main>
</template>
