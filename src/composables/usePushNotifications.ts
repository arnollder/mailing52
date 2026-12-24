import { computed, ref } from 'vue'
import { apiFetch, getAuthToken } from '@/composables/useAuth'
import { isIosDevice, isStandaloneDisplay } from '@/composables/usePwaInstall'

const ENABLED_KEY = 'mailing52-push-enabled'
const supported = ref(false)
const enabled = ref(false)
const busy = ref(false)
const error = ref('')

function urlBase64ToUint8Array(base64String: string) {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4)
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/')
  const raw = atob(base64)
  const out = new Uint8Array(raw.length)
  for (let i = 0; i < raw.length; i += 1) out[i] = raw.charCodeAt(i)
  return out
}

async function getRegistration() {
  if (!('serviceWorker' in navigator)) return null
  return navigator.serviceWorker.ready
}

export function usePushNotifications() {
  const iosNeedsHomeScreen = computed(() =>
    Boolean(getAuthToken()) && isIosDevice() && !isStandaloneDisplay()
  )
  const visible = computed(() =>
    Boolean(getAuthToken()) && (supported.value || iosNeedsHomeScreen.value)
  )

  async function init() {
    error.value = ''
    supported.value = typeof window !== 'undefined'
      && 'serviceWorker' in navigator
      && 'PushManager' in window
      && 'Notification' in window
    if (!supported.value) return
    try {
      enabled.value = localStorage.getItem(ENABLED_KEY) === '1'
      const reg = await getRegistration()
      const sub = await reg?.pushManager?.getSubscription()
      if (!sub && enabled.value) enabled.value = false
      if (sub && enabled.value) {
        /* already on */
      }
    } catch { /* ignore */ }
  }

  async function enable() {
    busy.value = true
    error.value = ''
    try {
      if (iosNeedsHomeScreen.value) {
        throw new Error('на iPhone сначала поставь приложение на экран «Домой», открой с иконки и включи пуш')
      }
      if (Notification.permission === 'denied') {
        throw new Error('уведомления запрещены в браузере')
      }
      if (Notification.permission !== 'granted') {
        const perm = await Notification.requestPermission()
        if (perm !== 'granted') throw new Error('нет разрешения на уведомления')
      }
      const keyRes = await apiFetch('/api/push/vapid-public-key')
      const keyData = await keyRes.json().catch(() => ({})) as { ok?: boolean, publicKey?: string, error?: string }
      if (!keyRes.ok || !keyData.publicKey) throw new Error(keyData.error || 'нет VAPID')

      const reg = await getRegistration()
      if (!reg?.pushManager) throw new Error('нет PushManager')
      let sub = await reg.pushManager.getSubscription()
      if (!sub) {
        sub = await reg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: urlBase64ToUint8Array(keyData.publicKey)
        })
      }
      const res = await apiFetch('/api/push/subscribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ subscription: sub.toJSON() })
      })
      const data = await res.json().catch(() => ({})) as { ok?: boolean, error?: string }
      if (!res.ok || !data.ok) throw new Error(data.error || `HTTP ${res.status}`)
      localStorage.setItem(ENABLED_KEY, '1')
      enabled.value = true
    } catch (err) {
      error.value = err instanceof Error ? err.message : 'ошибка push'
      enabled.value = false
      localStorage.removeItem(ENABLED_KEY)
    } finally {
      busy.value = false
    }
  }

  async function disable() {
    busy.value = true
    error.value = ''
    try {
      const reg = await getRegistration()
      const sub = await reg?.pushManager?.getSubscription()
      if (sub) {
        await apiFetch('/api/push/subscribe', {
          method: 'DELETE',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ endpoint: sub.endpoint })
        }).catch(() => {})
        await sub.unsubscribe().catch(() => {})
      }
      localStorage.removeItem(ENABLED_KEY)
      enabled.value = false
    } finally {
      busy.value = false
    }
  }

  async function toggle() {
    if (enabled.value) await disable()
    else await enable()
  }

  return { visible, supported, enabled, busy, error, iosNeedsHomeScreen, init, enable, disable, toggle }
}
