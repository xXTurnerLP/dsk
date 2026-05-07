import { defineConfig } from 'vite';
import { fileURLToPath, URL } from 'node:url';
import vue from '@vitejs/plugin-vue';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
    plugins: [vue(), tailwindcss()],
    resolve: {
        alias: {
            // Lets frontend code import shared event-name constants from
            // the sibling shared/ folder without messy ../../../ paths.
            '@shared': fileURLToPath(new URL('../shared', import.meta.url)),
        },
    },
    server: {
        port: 5173,
        fs: {
            // The @shared alias points outside the frontend root; Vite's
            // default fs.allow blocks that, so explicitly permit the parent.
            allow: ['..'],
        },
        // Proxy /api (HTTP + WS) to the backend so the browser can use
        // same-origin URLs in dev — no CORS, cookies just work.
        proxy: {
            '/api': {
                target: 'http://localhost:3000',
                changeOrigin: true,
                ws: true,
            },
        },
    },
});
