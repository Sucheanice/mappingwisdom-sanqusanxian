import { createRouter, createWebHistory } from "vue-router"

const router = createRouter({
  history: createWebHistory(),
  routes: [
    { path: "/", redirect: "/sanqu" },
    { path: "/sanqu", component: () => import("../views/SanquView.vue") },
  ],
})

export default router
