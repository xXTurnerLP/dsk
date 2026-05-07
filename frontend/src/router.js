import { createRouter, createWebHistory } from 'vue-router';
import { useAuthStore } from './stores/auth.js';
import Home from './views/Home.vue';
import Login from './views/Login.vue';
import Register from './views/Register.vue';
import AdminParkings from './views/admin/Parkings.vue';
import AdminTags from './views/admin/Tags.vue';
import AdminUsers from './views/admin/Users.vue';
import RechargeSuccess from './views/RechargeSuccess.vue';
import RechargeCancel from './views/RechargeCancel.vue';
import Transactions from './views/Transactions.vue';

const adminRoute = (path, name, component) => ({
    path,
    name,
    component,
    meta: { requiresAuth: true, requiresAdmin: true },
});

const router = createRouter({
    history: createWebHistory(),
    routes: [
        { path: '/', name: 'home', component: Home, meta: { requiresAuth: true } },
        { path: '/login', name: 'login', component: Login, meta: { guestOnly: true } },
        { path: '/register', name: 'register', component: Register, meta: { guestOnly: true } },
        { path: '/transactions', name: 'transactions', component: Transactions, meta: { requiresAuth: true } },
        { path: '/recharge/success', name: 'recharge-success', component: RechargeSuccess, meta: { requiresAuth: true } },
        { path: '/recharge/cancel', name: 'recharge-cancel', component: RechargeCancel, meta: { requiresAuth: true } },
        adminRoute('/admin/parkings', 'admin-parkings', AdminParkings),
        adminRoute('/admin/tags', 'admin-tags', AdminTags),
        adminRoute('/admin/users', 'admin-users', AdminUsers),
    ],
});

// Global guard: hydrate the auth store on first navigation, then enforce
// per-route access policy. `requiresAuth` redirects to /login (with a `next`
// query so we can come back); `guestOnly` redirects authed users home;
// `requiresAdmin` punts non-admins to home.
router.beforeEach(async (to) => {
    const auth = useAuthStore();
    if (!auth.loaded) await auth.fetchMe();

    if (to.meta.requiresAuth && !auth.isAuthed) {
        return { name: 'login', query: { next: to.fullPath } };
    }
    if (to.meta.requiresAdmin && !auth.isAdmin) {
        return { name: 'home' };
    }
    if (to.meta.guestOnly && auth.isAuthed) {
        return { name: 'home' };
    }
});

export default router;
