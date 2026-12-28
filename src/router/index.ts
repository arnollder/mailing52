import { createRouter, createWebHistory } from 'vue-router'
import { getAuthToken, useAuth } from '@/composables/useAuth'

export const router = createRouter({
  history: createWebHistory(),
  routes: [
    { path: '/login', name: 'login', component: () => import('../pages/LoginPage.vue'), meta: { public: true } },
    {
      path: '/',
      name: 'home',
      component: () => import('../pages/HomePage.vue'),
      meta: { roles: ['digital', 'mailer', 'member', 'site_admin', 'dev'] }
    },
    {
      path: '/schedule',
      name: 'schedule',
      component: () => import('../pages/SchedulePage.vue'),
      meta: { roles: ['digital', 'mailer', 'dev'] }
    },
    {
      path: '/flyers',
      name: 'flyers',
      component: () => import('../pages/FlyersPage.vue'),
      meta: { roles: ['digital', 'mailer', 'member', 'dev'] }
    },
    {
      path: '/urgent',
      name: 'urgent',
      component: () => import('../pages/UrgentPage.vue'),
      meta: { roles: ['digital', 'mailer', 'member', 'dev'] }
    },
    {
      path: '/channels',
      name: 'channels',
      component: () => import('../pages/ChannelsPage.vue'),
      meta: { roles: ['dev'] }
    },
    {
      path: '/stats',
      name: 'stats',
      component: () => import('../pages/StatsPage.vue'),
      meta: { roles: ['digital', 'dev'] }
    },
    {
      path: '/logs',
      name: 'logs',
      component: () => import('../pages/LogsPage.vue'),
      meta: { roles: ['dev'] }
    },
    {
      path: '/site',
      name: 'site',
      component: () => import('../pages/SiteChatPage.vue'),
      meta: { roles: ['digital', 'site_admin', 'member', 'dev'] }
    }
  ],
  scrollBehavior: () => ({ top: 0 })
})

router.beforeEach(async (to) => {
  if (to.meta.public) {
    if (getAuthToken() && to.name === 'login') {
      const { me, refreshMe, homePathFor, bootError } = useAuth()
      if (!me.value) await refreshMe()
      if (!me.value && getAuthToken() && bootError.value) return true
      return { path: homePathFor(me.value) }
    }
    return true
  }
  if (!getAuthToken()) return { path: '/login', query: { next: to.fullPath } }

  const { me, refreshMe, homePathFor, bootError } = useAuth()
  if (!me.value) {
    const m = await refreshMe()
    if (!m) {
      if (getAuthToken() && bootError.value) return true
      return { path: '/login' }
    }
  }
  const roles = to.meta.roles as string[] | undefined
  if (roles?.length && !roles.includes(me.value!.role)) {
    return { path: homePathFor(me.value) }
  }
  return true
})
