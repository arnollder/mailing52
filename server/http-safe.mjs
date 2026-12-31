/**
 * Заголовки и allowlist для исходящих URL.
 */

export const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
  'Cross-Origin-Opener-Policy': 'same-origin'
}

const PUSH_HOSTS = [
  'fcm.googleapis.com',
  'android.googleapis.com',
  'updates.push.services.mozilla.com',
  'web.push.apple.com'
]

const MAX_UPLOAD_HOSTS = [
  'iu.oneme.ru',
  'fu.oneme.ru',
  'omu.okcdn.ru',
  'omub.okcdn.ru',
  'platform-api2.max.ru'
]

function hostAllowed(hostname, exact, suffixes) {
  const host = String(hostname || '').toLowerCase()
  if (!host || host === 'localhost' || /^\d{1,3}(?:\.\d{1,3}){3}$/.test(host) || host.includes(':')) {
    return false
  }
  if (exact.includes(host)) return true
  return suffixes.some(suffix => host === suffix.slice(1) || host.endsWith(suffix))
}

export function assertPushEndpoint(endpoint) {
  let url
  try {
    url = new URL(String(endpoint || ''))
  } catch {
    throw Object.assign(new Error('некорректная подписка'), { status: 400 })
  }
  if (url.protocol !== 'https:') {
    throw Object.assign(new Error('некорректная подписка'), { status: 400 })
  }
  const ok = hostAllowed(url.hostname, PUSH_HOSTS, [
    '.push.apple.com',
    '.notify.windows.com',
    '.push.services.mozilla.com'
  ])
  if (!ok) {
    throw Object.assign(new Error('некорректная подписка'), { status: 400 })
  }
  return url.href
}

export function assertMaxUploadUrl(raw) {
  let url
  try {
    url = new URL(String(raw || ''))
  } catch {
    throw new Error('MAX: недопустимый адрес загрузки')
  }
  if (url.protocol !== 'https:') {
    throw new Error('MAX: недопустимый адрес загрузки')
  }
  const ok = hostAllowed(url.hostname, MAX_UPLOAD_HOSTS, ['.oneme.ru', '.okcdn.ru', '.max.ru'])
  if (!ok) throw new Error('MAX: недопустимый адрес загрузки')
  return url.href
}

export function applySecurityHeaders(headers = {}) {
  return { ...SECURITY_HEADERS, ...headers }
}
