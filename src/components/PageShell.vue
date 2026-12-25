<script setup lang="ts">
import { inject, onMounted, onUnmounted, ref, type Ref } from 'vue'
import { useRouter } from 'vue-router'
import { LogOut, Menu } from 'lucide-vue-next'
import InstallAppButton from '@/components/InstallAppButton.vue'
import PushToggle from '@/components/PushToggle.vue'
import ThemeToggle from '@/components/ThemeToggle.vue'
import { useAuth } from '@/composables/useAuth'
import { usePwaInstall } from '@/composables/usePwaInstall'
import { usePushNotifications } from '@/composables/usePushNotifications'

withDefaults(defineProps<{
  title: string
  /** Контент сам скроллится (чат) — без внешнего overflow */
  flush?: boolean
}>(), {
  flush: false
})

const openSidebar = inject<() => void>('openSidebar', () => {})
const expandSidebar = inject<() => void>('expandSidebar', () => {})
const sidebarCollapsed = inject<Ref<boolean>>('sidebarCollapsed', ref(false))
const router = useRouter()
const { me, logout } = useAuth()
const { visible: installVisible } = usePwaInstall()
const { visible: pushVisible, init: initPush, disable: disablePush } = usePushNotifications()
const isMobileBar = ref(
  typeof window !== 'undefined' && window.matchMedia('(max-width: 639px)').matches
)
const isDesktop = ref(
  typeof window !== 'undefined' && window.matchMedia('(min-width: 1024px)').matches
)
let mobileMq: MediaQueryList | null = null
let desktopMq: MediaQueryList | null = null

function syncMobileBar() {
  isMobileBar.value = Boolean(mobileMq && !mobileMq.matches)
}

function syncDesktop() {
  isDesktop.value = Boolean(desktopMq?.matches)
}

function onMenuClick() {
  if (isDesktop.value && sidebarCollapsed.value) {
    expandSidebar()
    return
  }
  openSidebar()
}

onMounted(() => {
  mobileMq = window.matchMedia('(min-width: 640px)')
  desktopMq = window.matchMedia('(min-width: 1024px)')
  syncMobileBar()
  syncDesktop()
  mobileMq.addEventListener('change', syncMobileBar)
  desktopMq.addEventListener('change', syncDesktop)
  initPush()
})

onUnmounted(() => {
  mobileMq?.removeEventListener('change', syncMobileBar)
  desktopMq?.removeEventListener('change', syncDesktop)
})

async function onLogout() {
  await disablePush().catch(() => {})
  logout()
  router.replace('/login')
}
</script>

<template>
  <div class="flex h-full min-h-0 min-w-0 flex-1 flex-col">
    <header class="flex h-14 shrink-0 items-center gap-2 border-b border-[var(--desk-line)] bg-[var(--desk-elevated)]/80 px-3 backdrop-blur-md sm:gap-3 sm:px-5">
      <div :class="sidebarCollapsed ? '' : 'lg:hidden'">
        <button
          type="button"
          class="btn btn-ghost btn-sm"
          aria-label="Открыть меню"
          title="Открыть меню"
          @click="onMenuClick"
        >
          <Menu class="size-4" />
        </button>
      </div>
      <slot name="leading" />
      <h1 class="sr-only">
        {{ title }}
      </h1>
      <div class="ms-auto flex shrink-0 items-center gap-1 sm:gap-2">
        <span
          v-if="me"
          class="hidden max-w-[8rem] truncate text-xs text-[var(--desk-muted)] md:inline"
          :title="me.label"
        >{{ me.label }}</span>
        <div
          v-if="!isMobileBar"
          class="contents"
        >
          <InstallAppButton />
          <PushToggle />
        </div>
        <ThemeToggle />
        <button
          type="button"
          class="btn btn-ghost btn-sm gap-1.5"
          aria-label="Выйти"
          title="Выйти"
          @click="onLogout"
        >
          <LogOut class="size-3.5" />
          <span class="hidden sm:inline text-xs">Выйти</span>
        </button>
        <slot name="actions" />
      </div>
    </header>
    <div
      v-if="isMobileBar && (installVisible || pushVisible)"
      class="flex flex-wrap items-center gap-2 border-b border-[var(--desk-line)] px-3 py-2"
    >
      <InstallAppButton />
      <PushToggle prominent />
    </div>
    <div
      v-if="$slots.toolbar"
      class="flex min-w-0 flex-wrap items-center gap-3 border-b border-[var(--desk-line)] px-4 py-2.5 sm:px-5"
    >
      <slot name="toolbar" />
    </div>
    <div
      class="min-h-0 min-w-0 flex-1"
      :class="flush ? 'flex flex-col overflow-hidden' : 'overflow-auto'"
    >
      <slot />
    </div>
  </div>
</template>
