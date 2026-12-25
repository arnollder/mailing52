/* Service worker — PWA install + web push for mailing52 */
self.addEventListener('install', (event) => {
  event.waitUntil(self.skipWaiting())
})

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim())
})

function parsePushPayload(event) {
  const fallback = {
    title: 'Рассылка М52',
    body: 'Новое уведомление',
    badge: null,
    url: '/',
    tag: 'mailing52'
  }
  if (!event.data) return fallback
  try {
    return { ...fallback, ...event.data.json() }
  } catch {
    return fallback
  }
}

async function setBadgeCount(count) {
  if (count == null) return
  const value = Number(count) || 0
  if (value > 0 && 'setAppBadge' in self.navigator) {
    await self.navigator.setAppBadge(value)
    return
  }
  if ('clearAppBadge' in self.navigator) {
    await self.navigator.clearAppBadge()
  }
}

self.addEventListener('push', (event) => {
  const data = parsePushPayload(event)
  event.waitUntil(
    (async () => {
      await self.registration.showNotification(data.title, {
        body: data.body,
        icon: '/icon-192.png',
        badge: '/icon-192.png',
        tag: data.tag || 'mailing52',
        renotify: true,
        data: { url: data.url || '/' }
      })
      await setBadgeCount(data.badge)
    })()
  )
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const targetUrl = event.notification.data?.url || '/'
  let absolute = new URL('/', self.location.origin).href
  try {
    const next = new URL(targetUrl, self.location.origin)
    if (next.origin === self.location.origin) absolute = next.href
  } catch { /* оставляем корень */ }

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(async (clients) => {
      for (const client of clients) {
        if (!client.url.startsWith(self.location.origin) || !('focus' in client)) continue
        if ('navigate' in client) {
          try {
            const navigated = await client.navigate(absolute)
            if (navigated && 'focus' in navigated) return navigated.focus()
          } catch { /* старый браузер — просто фокус */ }
        }
        return client.focus()
      }
      if (self.clients.openWindow) return self.clients.openWindow(absolute)
      return undefined
    })
  )
})
