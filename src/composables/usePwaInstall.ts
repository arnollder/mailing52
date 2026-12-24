import { computed, onBeforeUnmount, onMounted, ref, type Ref } from 'vue'

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>
}

const deferredPrompt: Ref<BeforeInstallPromptEvent | null> = ref(null)
const installed = ref(false)
let listenersAttached = false

export function isStandaloneDisplay() {
  if (typeof window === 'undefined') return false
  return (
    window.matchMedia('(display-mode: standalone)').matches
    || window.matchMedia('(display-mode: fullscreen)').matches
    || (window.navigator as Navigator & { standalone?: boolean }).standalone === true
  )
}

export function isIosDevice() {
  if (typeof window === 'undefined') return false
  return /iphone|ipad|ipod/i.test(window.navigator.userAgent)
}

function onBeforeInstallPrompt(event: Event) {
  event.preventDefault()
  deferredPrompt.value = event as BeforeInstallPromptEvent
}

function onAppInstalled() {
  deferredPrompt.value = null
  installed.value = true
}

export function ensurePwaListeners() {
  if (listenersAttached || typeof window === 'undefined') return
  listenersAttached = true

  if (isStandaloneDisplay()) {
    installed.value = true
    return
  }

  window.addEventListener('beforeinstallprompt', onBeforeInstallPrompt)
  window.addEventListener('appinstalled', onAppInstalled)
}

export function usePwaInstall() {
  const tipOpen = ref(false)

  const isIos = computed(() => isIosDevice())
  const canNativeInstall = computed(() => Boolean(deferredPrompt.value))
  const visible = computed(() => !installed.value)

  onMounted(() => {
    ensurePwaListeners()
    if (isStandaloneDisplay()) installed.value = true
  })

  async function install() {
    tipOpen.value = false

    if (deferredPrompt.value) {
      await deferredPrompt.value.prompt()
      const choice = await deferredPrompt.value.userChoice
      deferredPrompt.value = null
      if (choice.outcome === 'accepted') installed.value = true
      return
    }

    tipOpen.value = true
  }

  function closeTip() {
    tipOpen.value = false
  }

  onBeforeUnmount(() => {
    tipOpen.value = false
  })

  return {
    visible,
    canNativeInstall,
    isIos,
    tipOpen,
    install,
    closeTip
  }
}

export function registerServiceWorker() {
  if (typeof window === 'undefined' || !('serviceWorker' in navigator)) return
  ensurePwaListeners()
  navigator.serviceWorker.register('/sw.js').catch(() => {})
}
