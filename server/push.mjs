/**
 * Web Push (VAPID) — паттерн как litcom52, без FCM.
 */
import { createRequire } from 'node:module'
import { resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { readJsonFile, writeJsonFile, withLock } from './json-store.mjs'
import { assertPushEndpoint } from './http-safe.mjs'

const require = createRequire(import.meta.url)
const webpush = require('web-push')

const __dirname = dirname(fileURLToPath(import.meta.url))
const ROOT = resolve(__dirname, '..')
const DATA = resolve(ROOT, 'data')
const SUBS_JSON = resolve(DATA, 'push-subscriptions.json')

let configured = false

function readVapid() {
  const publicKey = String(process.env.VAPID_PUBLIC_KEY || '').trim()
  const privateKey = String(process.env.VAPID_PRIVATE_KEY || '').trim()
  const subject = String(process.env.VAPID_SUBJECT || 'mailto:digital@arnolder.ru').trim()
  if (!publicKey || !privateKey) return null
  return { publicKey, privateKey, subject }
}

export function isWebPushConfigured() {
  return Boolean(readVapid())
}

export function getVapidPublicKey() {
  return readVapid()?.publicKey || ''
}

function ensureVapid() {
  if (configured) return readVapid()
  const cfg = readVapid()
  if (!cfg) return null
  webpush.setVapidDetails(cfg.subject, cfg.publicKey, cfg.privateKey)
  configured = true
  return cfg
}

function loadSubs() {
  const raw = readJsonFile(SUBS_JSON, [])
  if (!Array.isArray(raw)) {
    throw Object.assign(new Error('битый json push-subscriptions.json — запись остановлена'), { status: 500 })
  }
  return raw
}

function saveSubs(list) {
  writeJsonFile(SUBS_JSON, list)
}

function withSubs(fn) {
  return withLock(SUBS_JSON, fn)
}

/**
 * @param {{ endpoint: string, keys?: { p256dh?: string, auth?: string }, orgId: string, role: string, label?: string }} sub
 */
export async function upsertPushSubscription(sub) {
  return withSubs(() => upsertPushSubscriptionLocked(sub))
}

function upsertPushSubscriptionLocked(sub) {
  const endpoint = assertPushEndpoint(sub.endpoint)
  if (!sub.keys?.p256dh || !sub.keys?.auth) {
    throw Object.assign(new Error('некорректная подписка'), { status: 400 })
  }
  const list = loadSubs()
  const next = {
    endpoint,
    keys: { p256dh: sub.keys.p256dh, auth: sub.keys.auth },
    orgId: sub.orgId,
    role: sub.role,
    label: sub.label || '',
    updatedAt: new Date().toISOString()
  }
  const i = list.findIndex(r => r.endpoint === endpoint)
  if (i >= 0) list[i] = { ...list[i], ...next }
  else list.push(next)
  saveSubs(list)
  return next
}

export async function removePushSubscription(endpoint, owner = null) {
  return withSubs(() => {
    const list = loadSubs()
    const row = list.find(r => r.endpoint === endpoint)
    if (!row) return false
    if (owner && (row.orgId !== owner.orgId || row.role !== owner.role)) {
      throw Object.assign(new Error('чужая подписка'), { status: 403 })
    }
    saveSubs(list.filter(r => r.endpoint !== endpoint))
    return true
  })
}

function listByRoles(roles) {
  const set = new Set(roles)
  return loadSubs().filter(r => set.has(r.role))
}

function listByOrg(orgId) {
  return loadSubs().filter(r => r.orgId === orgId)
}

function withDev(subs) {
  const seen = new Set(subs.map(r => r.endpoint))
  const extra = listByRoles(['dev']).filter(r => r.endpoint && !seen.has(r.endpoint))
  return extra.length ? subs.concat(extra) : subs
}

async function sendTo(subs, payload) {
  if (!ensureVapid()) {
    console.warn('[push] VAPID not configured — skip')
    return { sent: 0, failed: 0, skipped: true }
  }
  if (!subs.length) return { sent: 0, failed: 0, skipped: false }
  const body = JSON.stringify(payload)
  let sent = 0
  let failed = 0
  for (const row of subs) {
    try {
      await webpush.sendNotification(
        { endpoint: row.endpoint, keys: row.keys },
        body,
        { TTL: 60 * 60 }
      )
      sent += 1
    } catch (err) {
      failed += 1
      const status = err?.statusCode || err?.status
      console.warn('[push] fail', row.endpoint?.slice(0, 40), status, err?.message || err)
      if (status === 404 || status === 410) await removePushSubscription(row.endpoint)
    }
  }
  return { sent, failed, skipped: false }
}

/** Рассылка / модерация: digital + mailer (+ legacy operator) + мастер. */
export async function notifyMailers(payload) {
  return sendTo(withDev(listByRoles(['digital', 'mailer', 'operator'])), payload)
}

/** Основной токен Digital (+ legacy operator) + мастер. */
export async function notifyDigital(payload) {
  return sendTo(withDev(listByRoles(['digital', 'operator'])), payload)
}

/** Только мастер разработчика. */
export async function notifyDev(payload) {
  return sendTo(listByRoles(['dev']), payload)
}

const PACK_CHANNEL_LABEL = {
  telegram: 'Telegram',
  max: 'MAX',
  whatsapp: 'WhatsApp'
}
const PACK_PART_LABEL = {
  meditation: 'медитация',
  schedule: 'расписание'
}

/**
 * Неуспешные пункты утреннего pack: канал + часть (медитация/расписание).
 * @param {unknown} results
 * @returns {{ channel: string, part: string, error: string }[]}
 */
export function listMorningPackFailures(results) {
  if (!results || typeof results !== 'object') return []
  const out = []
  const nested = 'meditation' in results || 'schedule' in results
  const parts = nested
    ? ['meditation', 'schedule']
    : [null]
  for (const part of parts) {
    const row = part ? results[part] : results
    if (!row || typeof row !== 'object') continue
    for (const [ch, r] of Object.entries(row)) {
      if (r && typeof r === 'object' && r.ok) continue
      const error = r && typeof r === 'object' ? String(r.error || 'ошибка отправки') : 'ошибка отправки'
      out.push({
        channel: PACK_CHANNEL_LABEL[ch] || ch,
        part: part ? PACK_PART_LABEL[part] : '',
        error
      })
    }
  }
  return out
}

/**
 * Пуш Digital, если утренний pack не ушёл целиком.
 * @param {{ results?: unknown, error?: string | null, dryRun?: boolean, allOk?: boolean }} pack
 */
export async function notifyMorningPackFailure(pack) {
  if (!pack || pack.dryRun || pack.allOk === true) return { sent: 0, skipped: true }
  const fails = listMorningPackFailures(pack.results)
  const channels = []
  for (const fail of fails) {
    if (!channels.includes(fail.channel)) channels.push(fail.channel)
  }
  const parts = fails.map((f) => {
    const where = f.part ? `${f.channel} · ${f.part}` : f.channel
    return `${where}: ${f.error}`
  })
  const body = parts.length
    ? `Не ушло: ${channels.join(', ')}. ${parts.join('; ')}`
    : String(pack.error || 'ошибка запуска')
  return notifyDigital({
    title: parts.length ? 'Утро: не ушло в каналы' : 'Утро: ошибка запуска',
    body: body.slice(0, 180),
    url: '/schedule',
    tag: 'morning-pack-fail'
  })
}

export async function notifySiteAdmins(payload) {
  return sendTo(withDev(listByRoles(['digital', 'site_admin'])), payload)
}

export async function notifyOrg(orgId, payload) {
  return sendTo(withDev(listByOrg(orgId)), payload)
}

export async function notifyNewFlyerProposal(flyer) {
  return notifyMailers({
    title: 'Новый флаер',
    body: `${flyer.orgLabel || flyer.orgId || 'Группа'}: ${flyer.title}`,
    url: '/flyers',
    tag: `flyer-${flyer.id}`
  })
}

export async function notifyFlyerStatus(flyer, statusLabel) {
  if (!flyer.orgId) return { sent: 0 }
  const note = String(flyer.moderation?.note || '').trim()
  const body = note && /отклон/i.test(String(statusLabel || ''))
    ? `${flyer.title}: ${note}`
    : flyer.title
  return notifyOrg(flyer.orgId, {
    title: `Флаер: ${statusLabel}`,
    body: body.slice(0, 120),
    url: '/flyers',
    tag: `flyer-${flyer.id}-status`
  })
}

export async function notifyUrgentStatus(item, statusLabel) {
  if (!item.orgId) return { sent: 0 }
  return notifyOrg(item.orgId, {
    title: `Срочное: ${statusLabel}`,
    body: (item.text || '').slice(0, 100),
    url: '/urgent',
    tag: `urgent-${item.id}-status`
  })
}

export async function notifySiteChatNewMessage(thread, message) {
  return notifySiteAdmins({
    title: 'Сообщение админу сайта',
    body: `${thread.orgLabel || thread.orgId}: ${(message.text || (message.images?.length ? 'фото' : '')).slice(0, 100)}`,
    url: `/site?thread=${thread.id}`,
    tag: `site-chat-${thread.id}`
  })
}

export async function notifySiteChatReply(thread, message) {
  if (!thread.orgId) return { sent: 0 }
  return notifyOrg(thread.orgId, {
    title: 'Ответ админа сайта',
    body: (message.text || (message.images?.length ? 'фото' : 'ответ')).slice(0, 100),
    url: '/site',
    tag: `site-chat-${thread.id}-reply`
  })
}

export async function notifySiteChatDone(thread, message) {
  if (!thread.orgId) return { sent: 0 }
  return notifyOrg(thread.orgId, {
    title: message.done ? 'Отмечено выполнено' : 'Снята отметка',
    body: (message.text || 'сообщение').slice(0, 100),
    url: '/site',
    tag: `site-chat-${message.id}-done`
  })
}

export async function notifySiteChatRejected(thread, message) {
  if (!thread.orgId) return { sent: 0 }
  const note = String(message.rejectNote || '').trim()
  return notifyOrg(thread.orgId, {
    title: message.rejected ? 'Сообщение отклонено' : 'Снято отклонение',
    body: (note || message.text || 'сообщение').slice(0, 120),
    url: '/site',
    tag: `site-chat-${message.id}-reject`
  })
}
