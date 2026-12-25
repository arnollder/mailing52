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
      meta: { roles: ['digital', 'mailer', 'member'] }
    },
    {
      path: '/schedule',
      name: 'schedule',
      component: () => import('../pages/SchedulePage.vue'),
      meta: { roles: ['digital', 'mailer'] }
    },
    {
      path: '/flyers',
      name: 'flyers',
      component: () => import('../pages/FlyersPage.vue'),
      meta: { roles: ['digital', 'mailer', 'member'] }
    },
    {
      path: '/urgent',
      name: 'urgent',
      component: () => import('../pages/UrgentPage.vue'),
      meta: { roles: ['digital', 'mailer', 'member'] }
    },
    {
      path: '/channels',
      name: 'channels',
      component: () => import('../pages/ChannelsPage.vue'),
      meta: { roles: ['digital', 'mailer'] }
    },
    {
      path: '/stats',
      name: 'stats',
      component: () => import('../pages/StatsPage.vue'),
      meta: { roles: ['digital'] }
    },
    {
      path: '/site',
      name: 'site',
      component: () => import('../pages/SiteChatPage.vue'),
      meta: { roles: ['digital', 'site_admin', 'member'] }
    }
  ],
  scrollBehavior: () => ({ top: 0 })
})

router.beforeEach(async (to) => {
  if (to.meta.public) {
    if (getAuthToken() && to.name === 'login') {
      const { me, refreshMe, homePathFor } = useAuth()
      if (!me.value) await refreshMe()
      return { path: homePathFor(me.value) }
    }
    return true
  }
  if (!getAuthToken()) return { path: '/login', query: { next: to.fullPath } }

  const { me, refreshMe, homePathFor } = useAuth()
  if (!me.value) {
    const m = await refreshMe()
    if (!m) return { path: '/login' }
  }
  const roles = to.meta.roles as string[] | undefined
  if (roles?.length && !roles.includes(me.value!.role)) {
    return { path: homePathFor(me.value) }
  }
  return true
})
