<script setup>
import { onMounted, ref } from 'vue';
import { useTagsStore } from '../../stores/tags.js';
import { useUsersStore } from '../../stores/users.js';
import AppHeader from '../../components/AppHeader.vue';
import AddTagWizard from '../../components/AddTagWizard.vue';
import EditTagModal from '../../components/EditTagModal.vue';

const tags = useTagsStore();
const users = useUsersStore();

const wizardOpen = ref(false);
const editing = ref(null);

onMounted(() => {
    tags.refresh();
    users.refresh();
});

async function onDelete(tag) {
    const ok = window.confirm(`Delete tag "${tag.label}" (UID ${tag.uid_hex})?`);
    if (!ok) return;
    try {
        await tags.remove(tag.id);
    } catch (e) {
        window.alert(e.data?.error || e.message || 'Delete failed');
    }
}
</script>

<template>
    <main class="min-h-screen bg-slate-950 text-slate-100">
        <AppHeader />

        <div class="max-w-6xl mx-auto px-6 py-10 space-y-6">
            <div class="flex items-center justify-between">
                <div>
                    <p class="text-xs uppercase tracking-widest text-slate-500 mb-2">Admin</p>
                    <h1 class="text-2xl font-semibold tracking-tight">RFID tags</h1>
                </div>
                <button
                    @click="wizardOpen = true"
                    class="px-4 py-2 bg-emerald-500 hover:bg-emerald-400 text-emerald-950 rounded-md font-medium transition"
                >
                    Add tag
                </button>
            </div>

            <p v-if="tags.loading" class="text-sm text-slate-500">Loading…</p>
            <p v-else-if="tags.error" class="text-sm text-rose-400">{{ tags.error }}</p>

            <div
                v-else-if="tags.items.length === 0"
                class="bg-slate-900/50 border border-slate-800/50 rounded-xl p-8 text-center"
            >
                <p class="text-sm text-slate-400 mb-1">No tags yet</p>
                <p class="text-xs text-slate-600">Click "Add tag" and tap a card on a parking's reader to register one.</p>
            </div>

            <div
                v-else
                class="bg-slate-900/50 border border-slate-800/50 rounded-xl overflow-hidden"
            >
                <table class="w-full">
                    <thead>
                        <tr class="border-b border-slate-800/50">
                            <th class="text-left px-6 py-3 text-[10px] uppercase tracking-widest text-slate-500 font-medium">UID</th>
                            <th class="text-left px-6 py-3 text-[10px] uppercase tracking-widest text-slate-500 font-medium">Label</th>
                            <th class="text-left px-6 py-3 text-[10px] uppercase tracking-widest text-slate-500 font-medium">Assigned to</th>
                            <th class="px-6 py-3"></th>
                        </tr>
                    </thead>
                    <tbody>
                        <tr
                            v-for="t in tags.items"
                            :key="t.id"
                            class="border-b border-slate-800/30 last:border-b-0"
                        >
                            <td class="px-6 py-3.5 font-mono text-xs text-slate-500">{{ t.uid_hex }}</td>
                            <td class="px-6 py-3.5 text-sm font-medium">{{ t.label }}</td>
                            <td class="px-6 py-3.5 text-sm">
                                <span v-if="t.user_username" class="text-slate-200">{{ t.user_username }}</span>
                                <span v-else class="text-slate-600 italic">unassigned</span>
                            </td>
                            <td class="px-6 py-3.5 text-right whitespace-nowrap">
                                <button
                                    @click="editing = t"
                                    class="text-sm text-slate-400 hover:text-slate-100 mr-4 transition"
                                >
                                    Edit
                                </button>
                                <button
                                    @click="onDelete(t)"
                                    class="text-sm text-slate-500 hover:text-rose-400 transition"
                                >
                                    Delete
                                </button>
                            </td>
                        </tr>
                    </tbody>
                </table>
            </div>
        </div>

        <AddTagWizard
            :open="wizardOpen"
            @close="wizardOpen = false"
        />

        <EditTagModal
            v-if="editing"
            :tag="editing"
            @close="editing = null"
        />
    </main>
</template>
