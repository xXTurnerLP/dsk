<script setup>
import { ref, computed } from 'vue';
import { useRouter } from 'vue-router';
import { useAuthStore } from '../stores/auth.js';

const username = ref('');
const password = ref('');
const confirm = ref('');
const error = ref('');
const submitting = ref(false);

const passwordMismatch = computed(
    () => confirm.value.length > 0 && password.value !== confirm.value
);

const router = useRouter();
const auth = useAuthStore();

async function onSubmit() {
    error.value = '';
    if (passwordMismatch.value) {
        error.value = 'Passwords do not match';
        return;
    }
    submitting.value = true;
    try {
        await auth.register(username.value, password.value);
        router.replace('/');
    } catch (e) {
        error.value = e.data?.error || e.message || 'Registration failed';
    } finally {
        submitting.value = false;
    }
}
</script>

<template>
    <main class="min-h-screen bg-slate-950 text-slate-100 flex items-center justify-center px-6">
        <form @submit.prevent="onSubmit" class="w-full max-w-sm">
            <div class="mb-10">
                <p class="text-xs uppercase tracking-widest text-slate-500 mb-3">Parking</p>
                <h1 class="text-2xl font-semibold tracking-tight">Create account</h1>
            </div>

            <div class="space-y-4">
                <div>
                    <label class="block text-xs uppercase tracking-widest text-slate-500 mb-2">Username</label>
                    <input
                        v-model="username"
                        autocomplete="username"
                        autofocus
                        required
                        class="w-full px-3 py-2.5 bg-slate-900 border border-slate-800 rounded-md text-slate-100 placeholder:text-slate-600 focus:border-emerald-500 focus:outline-none transition"
                    />
                    <p class="text-xs text-slate-600 mt-1.5">3–32 chars, lowercase letters, digits, underscore</p>
                </div>

                <div>
                    <label class="block text-xs uppercase tracking-widest text-slate-500 mb-2">Password</label>
                    <input
                        v-model="password"
                        type="password"
                        autocomplete="new-password"
                        required
                        minlength="6"
                        class="w-full px-3 py-2.5 bg-slate-900 border border-slate-800 rounded-md text-slate-100 placeholder:text-slate-600 focus:border-emerald-500 focus:outline-none transition"
                    />
                    <p class="text-xs text-slate-600 mt-1.5">at least 6 characters</p>
                </div>

                <div>
                    <label class="block text-xs uppercase tracking-widest text-slate-500 mb-2">Confirm password</label>
                    <input
                        v-model="confirm"
                        type="password"
                        autocomplete="new-password"
                        required
                        class="w-full px-3 py-2.5 bg-slate-900 border rounded-md text-slate-100 placeholder:text-slate-600 focus:outline-none transition"
                        :class="passwordMismatch
                            ? 'border-rose-500 focus:border-rose-400'
                            : 'border-slate-800 focus:border-emerald-500'"
                    />
                </div>
            </div>

            <p v-if="error" class="text-sm text-rose-400 mt-4">{{ error }}</p>

            <button
                type="submit"
                :disabled="submitting || passwordMismatch"
                class="w-full mt-6 py-2.5 bg-emerald-500 hover:bg-emerald-400 text-emerald-950 disabled:bg-slate-800 disabled:text-slate-500 rounded-md font-medium transition"
            >
                {{ submitting ? 'Creating…' : 'Create account' }}
            </button>

            <p class="text-sm text-slate-500 mt-6 text-center">
                Already have an account?
                <RouterLink to="/login" class="text-slate-300 hover:text-emerald-400 transition">Sign in</RouterLink>
            </p>
        </form>
    </main>
</template>
