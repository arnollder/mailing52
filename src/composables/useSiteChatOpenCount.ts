import { computed, onMounted, onUnmounted, ref } from 'vue'
import { apiFetch, useAuth } from '@/composables/useAuth'

type ThreadOpen = {
  openCount?: number
}

const openCount = ref(0)

let inflight: Promise<void> | null = null
let pollTimer: ReturnType<typeof setInterval> | null = null
let subscribers = 0

function canSeeSiteChat(role: string | undefined) {
  return role === 'member' || role === 'digital' || role === 'site_admin' || role === 'dev'
}

export function publishSiteChatOpenCount(threads: ThreadOpen[]) {
  openCount.value = threads.reduce((sum, t) => sum + Number(t.openCount || 0), 0)
}

export function resetSiteChatOpenCount() {
  openCount.value = 0
}

async function fetchOpenCount() {
  if (inflight) return inflight
  inflight = (async () => {
    try {
      const { me } = useAuth()
      if (!canSeeSiteChat(me.value?.role)) {
        openCount.value = 0
        return
      }
      const res = await apiFetch('/api/site-chats')
      const data = await res.json().catch(() => ({})) as {
        ok?: boolean
        threads?: ThreadOpen[]
      }
      if (!res.ok || !data.ok || !Array.isArray(data.threads)) return
      publishSiteChatOpenCount(data.threads)
    } catch {
      /* сайдбар не орём тостом — чат сам покажет ошибку */
    } finally {
      inflight = null
    }
  })()
  return inflight
}

function startPolling() {
  if (pollTimer) return
  pollTimer = setInterval(() => {
    fetchOpenCount().catch(() => {})
  }, 12_000)
}

function stopPolling() {
  if (subscribers > 0) return
  if (pollTimer) {
    clearInterval(pollTimer)
    pollTimer = null
  }
}

export function useSiteChatOpenCount() {
  onMounted(() => {
    subscribers += 1
    fetchOpenCount().catch(() => {})
    startPolling()
  })

  onUnmounted(() => {
    subscribers = Math.max(0, subscribers - 1)
    stopPolling()
    if (subscribers === 0) resetSiteChatOpenCount()
  })

  const label = computed(() => {
    const n = openCount.value
    if (n <= 0) return ''
    return n > 99 ? '99+' : String(n)
  })

  return {
    openCount,
    openCountLabel: label,
    refresh: fetchOpenCount
  }
}
