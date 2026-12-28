<script setup lang="ts">
import { computed, onMounted, onUnmounted, provide, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import {
  CalendarDays,
  ChartPie,
  House,
  Image,
  LogOut,
  Megaphone,
  Menu,
  MessagesSquare,
  Radio,
  ScrollText,
  X
} from 'lucide-vue-next'
import { useAuth } from '@/composables/useAuth'
import { useChannels } from '@/composables/useChannels'
import { usePushNotifications } from '@/composables/usePushNotifications'
import { useSiteChatOpenCount } from '@/composables/useSiteChatOpenCount'

const COLLAPSE_KEY = 'mailing52-sidebar-collapsed'

function readCollapsed() {
  try {
    return localStorage.getItem(COLLAPSE_KEY) === '1'
  } catch {
    return false
  }
}

const route = useRoute()
const router = useRouter()
const open = ref(false)
const collapsed = ref(readCollapsed())
const isDesktop = ref(
  typeof window !== 'undefined' && window.matchMedia('(min-width: 1024px)').matches
)
let desktopMq: MediaQueryList | null = null
const { isOperator, isSiteAdmin, isDev, me, logout } = useAuth()
const { channels, onlineCount } = useChannels()
const { disable: disablePush } = usePushNotifications()
const { openCount: siteOpenCount, openCountLabel: siteOpenCountLabel } = useSiteChatOpenCount()

provide('openSidebar', () => {
  open.value = true
})

function syncDesktop() {
  isDesktop.value = Boolean(desktopMq?.matches)
}

function onKeydown(e: KeyboardEvent) {
  if (e.key === 'Escape' && open.value) close()
}

onMounted(() => {
  desktopMq = window.matchMedia('(min-width: 1024px)')
  syncDesktop()
  desktopMq.addEventListener('change', syncDesktop)
  window.addEventListener('keydown', onKeydown)
})

onUnmounted(() => {
  desktopMq?.removeEventListener('change', syncDesktop)
  window.removeEventListener('keydown', onKeydown)
})

watch(collapsed, (v) => {
  try {
    localStorage.setItem(COLLAPSE_KEY, v ? '1' : '0')
  } catch { /* ignore */ }
})

const allItems = [
  { label: 'Обзор', to: '/', icon: House, roles: ['member', 'digital', 'mailer', 'site_admin', 'dev'] as const },
  { label: 'Расписание', to: '/schedule', icon: CalendarDays, roles: ['digital', 'mailer', 'dev'] as const },
  { label: 'Рассылка', to: '/flyers', icon: Image, roles: ['member', 'digital', 'mailer', 'dev'] as const },
  { label: 'Единый Сайт', to: '/site', icon: MessagesSquare, roles: ['member', 'digital', 'site_admin', 'dev'] as const },
  { label: 'Срочное', to: '/urgent', icon: Megaphone, roles: ['member', 'digital', 'mailer', 'dev'] as const },
  { label: 'Каналы', to: '/channels', icon: Radio, roles: ['dev'] as const },
  { label: 'Статистика', to: '/stats', icon: ChartPie, roles: ['digital', 'dev'] as const },
  { label: 'Логи', to: '/logs', icon: ScrollText, roles: ['dev'] as const }
]

const items = computed(() => {
  const role = me.value?.role || 'member'
  return allItems.filter(i => (i.roles as readonly string[]).includes(role))
})

const channelTotal = computed(() => channels.value.length || 3)

const footerHint = computed(() => {
  if (isDev.value) return 'разработчик'
  if (isSiteAdmin.value) return 'админ сайта'
  if (isOperator.value) return `${onlineCount.value} / ${channelTotal.value}`
  return 'участник'
})

function isActive(path: string) {
  if (path === '/') return route.path === '/'
  return route.path.startsWith(path)
}

function navTitle(item: { label: string, to: string }) {
  if (item.to === '/site' && siteOpenCount.value) {
    return `${item.label} · ${siteOpenCountLabel.value}`
  }
  return item.label
}

function navAria(item: { label: string, to: string }) {
  if (item.to === '/site' && siteOpenCount.value) {
    return `${item.label}, невыполненных: ${siteOpenCount.value}`
  }
  return item.label
}

function close() {
  open.value = false
}

function toggleCollapsed() {
  collapsed.value = !collapsed.value
}

async function onLogout() {
  await disablePush().catch(() => {})
  logout()
  close()
  router.replace('/login')
}
</script>

<template>
  <div class="desk-shell flex h-dvh min-h-0 min-w-0 overflow-hidden text-[var(--desk-ink)]">
    <div
      v-if="open"
      class="desk-overlay fixed inset-0 z-30 lg:hidden"
      @click="close"
    />

    <aside
      class="fixed inset-y-0 left-0 z-40 flex min-h-0 w-60 flex-col border-r border-[var(--desk-line)] bg-[var(--desk-elevated)]/95 backdrop-blur-md transition-[transform,width] lg:static lg:flex lg:translate-x-0"
      :class="[
        open ? 'translate-x-0' : '-translate-x-full',
        collapsed ? 'lg:w-16' : 'lg:w-60'
      ]"
      :inert="!isDesktop && !open"
    >
      <div
        class="flex items-center gap-2.5 border-b border-[var(--desk-line)] px-3 py-3.5"
        :class="collapsed ? 'lg:flex-col lg:gap-2 lg:px-2' : ''"
      >
        <RouterLink
          :to="isSiteAdmin ? '/site' : '/'"
          class="flex min-w-0 items-center gap-2.5"
          :class="collapsed ? 'lg:justify-center' : ''"
          :title="collapsed ? 'Digital М52' : undefined"
          @click="close"
        >
          <span class="grid size-9 shrink-0 place-items-center rounded-xl bg-moss-500/15 text-xs font-bold tracking-wide text-moss-400 ring-1 ring-moss-400/30">
            NA
          </span>
          <span
            class="min-w-0 leading-tight"
            :class="collapsed ? 'lg:hidden' : ''"
          >
            <span class="font-display block truncate text-[15px] font-semibold">Digital</span>
            <span class="block truncate text-[11px] text-[var(--desk-muted)]">М52</span>
          </span>
        </RouterLink>
        <div class="ms-auto lg:hidden">
          <button
            type="button"
            class="btn btn-ghost"
            aria-label="Закрыть меню"
            title="Закрыть меню"
            @click="close"
          >
            <X class="size-4" />
          </button>
        </div>
        <div
          class="hidden lg:block"
          :class="collapsed ? '' : 'ms-auto'"
        >
          <button
            type="button"
            class="btn btn-ghost"
            :aria-label="collapsed ? 'Развернуть меню' : 'Свернуть меню'"
            :title="collapsed ? 'Развернуть меню' : 'Свернуть меню'"
            :aria-expanded="!collapsed"
            @click="toggleCollapsed"
          >
            <Menu class="size-4" />
          </button>
        </div>
      </div>

      <nav class="flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto px-2 py-3">
        <RouterLink
          v-for="item in items"
          :key="item.to"
          :to="item.to"
          class="relative flex items-center gap-2.5 rounded-xl px-3 py-2 text-sm transition-colors"
          :class="[
            isActive(item.to)
              ? 'nav-link-active'
              : 'nav-link-idle text-[var(--desk-muted)]',
            collapsed ? 'lg:justify-center lg:px-2' : ''
          ]"
          :title="collapsed ? navTitle(item) : undefined"
          :aria-label="navAria(item)"
          @click="close"
        >
          <component
            :is="item.icon"
            class="size-4 shrink-0"
          />
          <span :class="collapsed ? 'lg:hidden' : ''">{{ item.label }}</span>
          <span
            v-if="item.to === '/site' && siteOpenCount"
            class="rounded-full bg-amber-500/20 px-1.5 text-[10px] font-semibold text-amber-600 dark:text-amber-300"
            :class="collapsed ? 'ms-auto lg:absolute lg:-end-0.5 lg:-top-0.5 lg:ms-0 lg:px-1' : 'ms-auto'"
          >{{ siteOpenCountLabel }}</span>
        </RouterLink>
      </nav>

      <div
        class="space-y-3 border-t border-[var(--desk-line)] px-3 py-3.5"
        :class="collapsed ? 'lg:px-2' : ''"
      >
        <div
          class="rounded-xl bg-moss-500/10 px-3 py-2.5 ring-1 ring-moss-400/20"
          :class="collapsed ? 'lg:hidden' : ''"
        >
          <p class="mb-1 text-[10px] uppercase tracking-[0.14em] text-moss-400/80">
            {{ me?.label || '—' }}
          </p>
          <p class="text-[12px] text-[var(--desk-muted)]">
            {{ footerHint }}
          </p>
        </div>
        <RouterLink
          v-if="!isSiteAdmin"
          to="/urgent"
          class="btn btn-danger btn-sm btn-block"
          title="Срочное сообщение"
          aria-label="Срочное сообщение"
          @click="close"
        >
          <Megaphone class="size-3.5" />
          <span :class="collapsed ? 'lg:hidden' : ''">Срочное сообщение</span>
        </RouterLink>
        <RouterLink
          v-else
          to="/site"
          class="btn btn-primary btn-sm btn-block"
          title="Единый Сайт"
          aria-label="Единый Сайт"
          @click="close"
        >
          <MessagesSquare class="size-3.5" />
          <span :class="collapsed ? 'lg:hidden' : ''">Единый Сайт</span>
        </RouterLink>
        <button
          type="button"
          class="btn btn-outline btn-sm btn-block"
          title="Выйти"
          aria-label="Выйти"
          @click="onLogout"
        >
          <LogOut class="size-3.5" />
          <span :class="collapsed ? 'lg:hidden' : ''">Выйти</span>
        </button>
      </div>
    </aside>

    <div class="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
      <slot />
    </div>
  </div>
</template>
