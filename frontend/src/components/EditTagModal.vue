<script setup>
import { ref, watch, onMounted } from 'vue';
import { useTagsStore } from '../stores/tags.js';
import { useUsersStore } from '../stores/users.js';

const props = defineProps({
    tag: { type: Object, required: true },
});
const emit = defineEmits(['close', 'saved']);

const tags = useTagsStore();
const users = useUsersStore();

const label = ref('');
const userId = ref(null);
const error = ref('');
const submitting = ref(false);

watch(() => props.tag, (t) => {
    label.value = t.label;
    userId.value = t.user_id;
}, { immediate: true });

onMounted(() => {
    if (users.items.length === 0) users.refresh();
});

async function save() {
    error.value = '';
    if (!label.value.trim()) {
        error.value = 'Label is required';
        return;
    }
    submitting.value = true;
    try {
        await tags.update(props.tag.id, {
            label: label.value.trim(),
            user_id: userId.value,
        });
        emit('saved');
        emit('close');
    } catch (e) {
        error.value = e.data?.error || e.message || 'Save failed';
    } finally {
        submitting.value = false;
    }
}
</script>

<template>
    <div
        class="fixed inset-0 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center z-50 p-4"
        @click.self="emit('close')"
    >
        <div class="bg-slate-900 border border-slate-800 rounded-xl shadow-2xl w-full max-w-md">
            <div class="px-6 py-5 border-b border-slate-800/60">
                <h2 class="text-base font-semibold tracking-tight">Edit tag</h2>
            </div>

            <form @submit.prevent="save" class="px-6 py-5 space-y-4">
                <div>
                    <label class="block text-xs uppercase tracking-widest text-slate-500 mb-2">UID</label>
                    <input
                        :value="tag.uid_hex"
                        readonly
                        class="w-full px-3 py-2 bg-slate-950 border border-slate-800 rounded-md text-slate-500 font-mono text-sm"
                    />
                </div>

                <div>
                    <label class="block text-xs uppercase tracking-widest text-slate-500 mb-2">Label</label>
                    <input
                        v-model="label"
                        autofocus
                        required
                        maxlength="64"
                        class="w-full px-3 py-2 bg-slate-950 border border-slate-800 rounded-md text-slate-100 focus:border-emerald-500 focus:outline-none transition"
                    />
                </div>

                <div>
                    <label class="block text-xs uppercase tracking-widest text-slate-500 mb-2">Assigned to</label>
                    <select
                        v-model="userId"
                        class="w-full px-3 py-2 bg-slate-950 border border-slate-800 rounded-md text-slate-100 focus:border-emerald-500 focus:outline-none transition"
                    >
                        <option :value="null">— Unassigned —</option>
                        <option v-for="u in users.items" :key="u.id" :value="u.id">
                            {{ u.username }} ({{ u.role }})
                        </option>
                    </select>
                </div>

                <p v-if="error" class="text-sm text-rose-400">{{ error }}</p>
            </form>

            <div class="px-6 py-4 border-t border-slate-800/60 flex justify-end gap-3">
                <button
                    type="button"
                    @click="emit('close')"
                    :disabled="submitting"
                    class="px-4 py-2 text-sm text-slate-400 hover:text-slate-100 transition"
                >
                    Cancel
                </button>
                <button
                    type="button"
                    @click="save"
                    :disabled="submitting"
                    class="px-4 py-2 bg-emerald-500 hover:bg-emerald-400 text-emerald-950 disabled:bg-slate-800 disabled:text-slate-500 rounded-md font-medium text-sm transition"
                >
                    {{ submitting ? 'Saving…' : 'Save' }}
                </button>
            </div>
        </div>
    </div>
</template>
