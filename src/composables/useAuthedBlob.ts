import { onUnmounted, ref, watch, type Ref } from 'vue'
import { apiFetch } from '@/composables/useAuth'

const cache = new Map<string, string>()
const inflight = new Map<string, Promise<string | null>>()

function isLocalUrl(url: string) {
  return url.startsWith('blob:') || url.startsWith('data:')
}

export async function fetchAuthedBlobUrl(url: string | null | undefined): Promise<string | null> {
  if (!url) return null
  if (isLocalUrl(url)) return url
  const hit = cache.get(url)
  if (hit) return hit
  const pending = inflight.get(url)
  if (pending) return pending
  const job = (async () => {
    const res = await apiFetch(url)
    if (!res.ok) return null
    const blob = await res.blob()
    const objectUrl = URL.createObjectURL(blob)
    cache.set(url, objectUrl)
    return objectUrl
  })().finally(() => {
    inflight.delete(url)
  })
  inflight.set(url, job)
  return job
}

export function useAuthedBlobUrl(source: Ref<string | null | undefined>) {
  const blobUrl = ref<string | null>(null)

  async function refresh() {
    const url = source.value
    if (!url) {
      blobUrl.value = null
      return
    }
    if (isLocalUrl(url)) {
      blobUrl.value = url
      return
    }
    blobUrl.value = await fetchAuthedBlobUrl(url)
  }

  watch(source, () => {
    refresh().catch(() => {
      blobUrl.value = null
    })
  }, { immediate: true })

  onUnmounted(() => {
    /* кэш живёт на сессию страницы; revoke на logout не обязателен */
  })

  return blobUrl
}

