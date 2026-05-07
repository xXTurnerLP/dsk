import { createApp, watch } from 'vue';
import { createPinia } from 'pinia';
import App from './App.vue';
import router from './router.js';
import { useAuthStore } from './stores/auth.js';
import { useWsStore } from './stores/ws.js';
import './style.css';

const app = createApp(App);
app.use(createPinia());
app.use(router);

// Tie the live-updates WS lifecycle to auth state. The store actions are
// idempotent (connect() is a no-op when already connected, disconnect() is
// a no-op when already closed), so this watcher safely handles login and
// logout transitions in either direction.
const auth = useAuthStore();
const ws = useWsStore();
watch(
    () => auth.isAuthed,
    (isAuthed) => {
        if (isAuthed) ws.connect();
        else ws.disconnect();
    },
    { immediate: true }
);

app.mount('#app');
