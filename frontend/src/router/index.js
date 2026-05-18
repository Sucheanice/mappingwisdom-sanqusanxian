import { createRouter, createWebHistory } from "vue-router";
const router = createRouter({
    history: createWebHistory(),
    routes: [
        { path: "/", redirect: "/sanqu-ai" },
        { path: "/sanqu-ai", component: () => import("../views/SanquViewAI.vue") },
    ],
});
export default router;
