import { createRouter, createWebHistory } from 'vue-router'
import { getAuthToken, useAuth } from '@/composables/useAuth'

export const router = createRouter({
  history: createWebHistory(),
  routes: [
    { path: '/login', name: 'login', component: () => import('../pages/LoginPage.vue'), meta: { public: true } },
    { path: '/', name: 'home', component: () => import('../pages/HomePage.vue') },
    {
      path: '/schedule',
      name: 'schedule',
      component: () => import('../pages/SchedulePage.vue'),
      meta: { roles: ['operator'] }
    },
    { path: '/flyers', name: 'flyers', component: () => import('../pages/FlyersPage.vue') },
    { path: '/urgent', name: 'urgent', component: () => import('../pages/UrgentPage.vue') },
    {
      path: '/channels',
      name: 'channels',
      component: () => import('../pages/ChannelsPage.vue'),
      meta: { roles: ['operator'] }
    }
  ],
  scrollBehavior: () => ({ top: 0 })
})

router.beforeEach(async (to) => {
  if (to.meta.public) {
    if (getAuthToken() && to.name === 'login') return { path: '/' }
    return true
  }
  if (!getAuthToken()) return { path: '/login', query: { next: to.fullPath } }

  const { me, refreshMe, isOperator } = useAuth()
  if (!me.value) {
    const m = await refreshMe()
    if (!m) return { path: '/login' }
  }
  const roles = to.meta.roles as string[] | undefined
  if (roles?.length && !roles.includes(me.value!.role)) {
    return { path: isOperator.value ? '/' : '/flyers' }
  }
  return true
})
