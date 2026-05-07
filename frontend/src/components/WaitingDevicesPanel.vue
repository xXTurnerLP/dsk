<script setup>
defineProps({
    devices: { type: Array, required: true },
});
defineEmits(['claim']);

function formatAge(iso) {
    const t = new Date(iso).getTime();
    const seconds = Math.max(0, Math.floor((Date.now() - t) / 1000));
    if (seconds < 60) return `${seconds}s ago`;
    if (seconds < 3600) return `${Math.floor(seconds / 60)}m ago`;
    return new Date(iso).toLocaleString();
}
</script>

<template>
    <section
        v-if="devices.length > 0"
        class="bg-amber-950/20 border border-amber-900/40 rounded-xl overflow-hidden"
    >
        <div class="px-6 py-4 border-b border-amber-900/30 flex items-center justify-between">
            <div class="flex items-center gap-2">
                <span class="relative flex h-2 w-2">
                    <span class="absolute inline-flex h-full w-full rounded-full bg-amber-400 opacity-75 animate-ping"></span>
                    <span class="relative inline-flex rounded-full h-2 w-2 bg-amber-400"></span>
                </span>
                <p class="text-xs uppercase tracking-widest text-amber-300/90 font-medium">
                    Waiting devices ({{ devices.length }})
                </p>
            </div>
            <p class="text-xs text-amber-200/40">unclaimed · click to bind to a parking</p>
        </div>

        <ul class="divide-y divide-amber-900/20">
            <li
                v-for="d in devices"
                :key="d.token"
                class="flex items-center justify-between px-6 py-3.5"
            >
                <div>
                    <code class="text-sm font-mono text-amber-100">{{ d.token }}</code>
                    <span class="ml-3 text-xs text-amber-200/40">{{ formatAge(d.connected_at) }}</span>
                </div>
                <button
                    @click="$emit('claim', d)"
                    class="px-3.5 py-1.5 bg-amber-500 hover:bg-amber-400 text-amber-950 rounded-md text-sm font-medium transition"
                >
                    Claim
                </button>
            </li>
        </ul>
    </section>
</template>
