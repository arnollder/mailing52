import { computed, ref } from 'vue'

export type AuthRole = 'member' | 'digital' | 'mailer' | 'site_admin'
export type AuthMe = {
  role: AuthRole
  orgType: 'group' | 'committee' | 'staff'
  orgId: string
  label: string
}

const STORAGE_KEY = 'mailing52-token'

const token = ref('')
const me = ref<AuthMe | null>(null)
const bootstrapped = ref(false)
const bootError = ref('')

function readStored() {
  try {
    return String(localStorage.getItem(STORAGE_KEY) || '').trim()
  } catch {
    return ''
  }
}

function writeStored(value: string) {
  try {
    if (value) localStorage.setItem(STORAGE_KEY, value)
    else localStorage.removeItem(STORAGE_KEY)
  } catch { /* ignore */ }
}

export function getAuthToken() {
  return token.value || readStored()
}

export function authHeaders(extra: HeadersInit = {}): HeadersInit {
  const t = getAuthToken()
  return {
    ...extra,
    ...(t ? { Authorization: `Bearer ${t}` } : {})
  }
}

export async function apiFetch(input: string, init: RequestInit = {}) {
  const headers = new Headers(init.headers || {})
  const t = getAuthToken()
  if (t && !headers.has('Authorization')) headers.set('Authorization', `Bearer ${t}`)
  return fetch(input, { ...init, headers })
}

function normalizeRole(role: string | undefined): AuthRole {
  if (role === 'operator' || role === 'digital') return 'digital'
  if (role === 'mailer') return 'mailer'
  if (role === 'site_admin' || role === 'site-admin') return 'site_admin'
  return 'member'
}

export function useAuth() {
  const isAuthed = computed(() => Boolean(me.value && token.value))
  /** Рассылка: digital | mailer (бывший operator) */
  const isOperator = computed(() => me.value?.role === 'digital' || me.value?.role === 'mailer')
  const isMember = computed(() => me.value?.role === 'member')
  const canSiteAdmin = computed(() => me.value?.role === 'digital' || me.value?.role === 'site_admin')
  const isSiteAdmin = computed(() => me.value?.role === 'site_admin')

  function homePathFor(m: AuthMe | null | undefined) {
    if (!m) return '/login'
    if (m.role === 'site_admin') return '/site'
    if (m.role === 'member') return '/flyers'
    return '/'
  }

  async function refreshMe() {
    const t = getAuthToken()
    if (!t) {
      me.value = null
      token.value = ''
      return null
    }
    token.value = t
    const res = await fetch('/api/me', { headers: { Authorization: `Bearer ${t}` } })
    const data = await res.json().catch(() => ({})) as { ok?: boolean, me?: AuthMe, error?: string }
    if (!res.ok || !data.ok || !data.me) {
      me.value = null
      token.value = ''
      writeStored('')
      bootError.value = data.error || `HTTP ${res.status}`
      return null
    }
    me.value = {
      ...data.me,
      role: normalizeRole(data.me.role)
    }
    bootError.value = ''
    return me.value
  }

  async function login(raw: string) {
    const t = String(raw || '').trim()
    if (!t) throw new Error('введи токен')
    writeStored(t)
    token.value = t
    const m = await refreshMe()
    if (!m) throw new Error(bootError.value || 'неверный токен')
    return m
  }

  function logout() {
    token.value = ''
    me.value = null
    writeStored('')
  }

  async function bootstrap() {
    token.value = readStored()
    try {
      if (token.value) await refreshMe()
    } finally {
      bootstrapped.value = true
    }
  }

  function authedImageUrl(url: string | null | undefined) {
    if (!url) return null
    const t = getAuthToken()
    if (!t) return url
    const join = url.includes('?') ? '&' : '?'
    return `${url}${join}token=${encodeURIComponent(t)}`
  }

  return {
    token,
    me,
    bootstrapped,
    bootError,
    isAuthed,
    isOperator,
    isMember,
    canSiteAdmin,
    isSiteAdmin,
    homePathFor,
    login,
    logout,
    refreshMe,
    bootstrap,
    authedImageUrl
  }
}
