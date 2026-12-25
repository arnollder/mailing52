/**
 * Флаеры: CRUD + окна D−7 / D−3 / D−0 + ручная отправка.
 */
import { randomUUID } from 'node:crypto'
import {
  mkdirSync, writeFileSync, existsSync, readdirSync, rmSync
} from 'node:fs'
import { resolve, dirname, extname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { moscowNow } from './schedule.mjs'
import { readJsonFile, writeJsonFile, withLock } from './json-store.mjs'
import { publicFlyerSendResults } from './public-results.mjs'

const __dirname = dirname(fileURLToPath(import.meta.url))
const ROOT = resolve(__dirname, '..')
const DATA_DIR = resolve(ROOT, 'data')
const FLYERS_JSON = resolve(DATA_DIR, 'flyers.json')
const FLYERS_FILES = resolve(DATA_DIR, 'flyers')

const ALLOWED_MIME = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif'])
const AUTO_WINDOWS = ['d7', 'd3', 'd0']

function loadList() {
  const raw = readJsonFile(FLYERS_JSON, [])
  if (!Array.isArray(raw)) {
    throw Object.assign(new Error('битый json flyers.json — запись остановлена'), { status: 500 })
  }
  return raw
}

function saveList(list) {
  writeJsonFile(FLYERS_JSON, list)
}

function withFlyers(fn) {
  return withLock(FLYERS_JSON, fn)
}

function publicFlyer(f) {
  if (!f) return null
  const { imagePath: _imagePath, ...rest } = f
  return {
    ...rest,
    sendResults: publicFlyerSendResults(f.sendResults),
    hasImage: Boolean(f.imagePath),
    imageUrl: f.imagePath ? `/api/flyers/${f.id}/image` : null,
    pendingManual: pendingChannels(f, 'manual', flyerDryRunEnabled())
  }
}

export function listFlyers({ orgId, role } = {}) {
  let list = loadList()
    .slice()
    .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
  if (role === 'member') list = list.filter(f => Boolean(orgId) && f.orgId === orgId)
  return list.map(publicFlyer)
}

export function getFlyer(id) {
  return publicFlyer(loadList().find(f => f.id === id) || null)
}

export function getFlyerRaw(id) {
  return loadList().find(f => f.id === id) || null
}

export function resolveFlyerImagePath(flyer) {
  if (!flyer?.imagePath || !flyer?.id) return null
  const base = resolve(FLYERS_FILES, flyer.id)
  const name = String(flyer.imagePath).split(/[/\\]/).pop()
  if (!name || name.includes('..')) return null
  const safe = resolve(base, name)
  if (!safe.startsWith(base + '/') && safe !== base) return null
  return existsSync(safe) ? safe : null
}

function isValidYmd(ymd) {
  const s = String(ymd || '')
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false
  const [y, m, d] = s.split('-').map(Number)
  const dt = new Date(Date.UTC(y, m - 1, d))
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d
}

function ymdToUtcMs(ymd) {
  const [y, m, d] = ymd.split('-').map(Number)
  return Date.UTC(y, m - 1, d, 12, 0, 0)
}

export function daysUntilEvent(eventDate, todayYmd = moscowNow().ymd) {
  if (!isValidYmd(eventDate) || !isValidYmd(todayYmd)) return NaN
  return Math.round((ymdToUtcMs(eventDate) - ymdToUtcMs(todayYmd)) / 86_400_000)
}

function removeFlyerDir(id) {
  const dir = join(FLYERS_FILES, id)
  if (!existsSync(dir)) return false
  rmSync(dir, { recursive: true, force: true })
  return true
}

/** Картинку можно сносить: день после eventDate (МСК) и позже. */
function flyerImageExpired(eventDate, todayYmd) {
  const days = daysUntilEvent(eventDate, todayYmd)
  return Number.isFinite(days) && days <= -1
}

function dueAutoWindows(days) {
  if (!Number.isFinite(days) || days < 0) return []
  if (days === 0) return ['d0']
  if (days <= 3) return ['d3']
  if (days <= 7) return ['d7']
  return []
}

/** Окно уже «закрыто» для текущего режима dry-run/боевого. */
function windowConsumed(flyer, key, dryRun) {
  const v = flyer.sentWindows?.[key]
  if (!v) return false
  if (typeof v === 'object' && v.dryRun) return Boolean(dryRun)
  return true
}

function channelSettled(result, dryRun) {
  if (!result?.ok) return false
  if (result.dryRun && !dryRun) return false
  return true
}

function channelSettledAnywhere(flyer, channel, dryRun) {
  const results = flyer.sendResults || {}
  for (const window of [...AUTO_WINDOWS, 'manual']) {
    if (channelSettled(results[window]?.[channel], dryRun)) return true
  }
  return false
}

/**
 * Каналы, которые ещё нужно слать в это окно.
 * Старые флаеры без sendResults: закрытое окно = всё уже ушло.
 */
function pendingChannels(flyer, window, dryRun) {
  const channels = flyer.channels || []
  const prev = flyer.sendResults?.[window]
  if (prev && typeof prev === 'object' && Object.keys(prev).length) {
    return channels.filter(c => !channelSettled(prev[c], dryRun) && !channelSettledAnywhere(flyer, c, dryRun))
  }
  if (window === 'manual') {
    return channels.filter(c => !channelSettledAnywhere(flyer, c, dryRun))
  }
  if (windowConsumed(flyer, window, dryRun)) return []
  return channels.filter(c => !channelSettledAnywhere(flyer, c, dryRun))
}

export function flyerDryRunEnabled() {
  return process.env.FLYER_DRY_RUN === '1'
}

export function formatEventDateRu(ymd) {
  try {
    const [y, m, d] = ymd.split('-').map(Number)
    return new Intl.DateTimeFormat('ru-RU', {
      day: 'numeric',
      month: 'long',
      year: 'numeric',
      timeZone: 'UTC'
    }).format(new Date(Date.UTC(y, m - 1, d)))
  } catch {
    return ymd
  }
}

/**
 * @param {'d7'|'d3'|'d0'|'manual'} window
 * @param {{ title: string, eventDate: string, caption?: string }} flyer
 */
export function buildFlyerCaption(window, flyer) {
  const dateRu = formatEventDateRu(flyer.eventDate)
  let head = 'Анонс'
  if (window === 'd7') head = 'Через 7 дней'
  else if (window === 'd3') head = 'Через 3 дня'
  else if (window === 'd0') head = 'Сегодня'
  const lines = [
    `${head} · ${flyer.title} · ${dateRu}`
  ]
  if (flyer.place) lines.push(flyer.place)
  const cap = String(flyer.caption || '').trim()
  if (cap) {
    lines.push('')
    lines.push(cap)
  }
  return lines.join('\n')
}

function validatePayload({ title, eventDate, channels }) {
  if (!title?.trim()) return 'нужно название'
  if (!isValidYmd(eventDate)) return 'дата мероприятия YYYY-MM-DD'
  if (!Array.isArray(channels) || !channels.length) return 'выбери канал'
  return null
}

function markDueWindows(flyer, sentWindows, dryRun, nowIso, todayYmd) {
  const days = daysUntilEvent(flyer.eventDate, todayYmd)
  if (!Number.isFinite(days)) return
  const stamp = dryRun ? { at: nowIso, dryRun: true } : nowIso
  if (days <= 7) sentWindows.d7 = sentWindows.d7 || stamp
  if (days <= 3) sentWindows.d3 = sentWindows.d3 || stamp
  if (days <= 0) sentWindows.d0 = sentWindows.d0 || stamp
}

/**
 * @param {{
 *   title: string,
 *   eventDate: string,
 *   caption?: string,
 *   place?: string,
 *   type?: string,
 *   channels: string[],
 *   file?: { buffer: Buffer, filename: string, mime: string } | null,
 *   orgId?: string,
 *   orgLabel?: string,
 *   createdByRole?: string,
 *   status?: string
 * }} input
 */
export async function createFlyer(input) {
  return withFlyers(() => {
    const err = validatePayload({
      title: input.title,
      eventDate: input.eventDate,
      channels: input.channels
    })
    if (err) throw Object.assign(new Error(err), { status: 400 })

    if (input.file?.buffer?.length) {
      const mime = input.file.mime || ''
      const okExt = /\.(jpe?g|png|webp|gif)$/i.test(input.file.filename || '')
      const okMime = ALLOWED_MIME.has(mime)
      if (mime && mime !== 'application/octet-stream' && !okMime) {
        throw Object.assign(new Error('только jpeg/png/webp/gif'), { status: 400 })
      }
      if (!okMime && !okExt) {
        throw Object.assign(new Error('только jpeg/png/webp/gif'), { status: 400 })
      }
    }

    const id = randomUUID().slice(0, 8)
    const now = new Date().toISOString()
    let imagePath = null

    if (input.file?.buffer?.length) {
      const dir = join(FLYERS_FILES, id)
      mkdirSync(dir, { recursive: true })
      const ext = extname(input.file.filename) || mimeExt(input.file.mime) || '.jpg'
      const name = `flyer${ext}`
      writeFileSync(join(dir, name), input.file.buffer)
      imagePath = `data/flyers/${id}/${name}`
    }

    const role = input.createdByRole || 'operator'
    const status = input.status || (role === 'member' ? 'pending' : 'scheduled')

    const flyer = {
      id,
      title: input.title.trim(),
      type: input.type || 'other',
      eventDate: input.eventDate,
      place: String(input.place || '').trim(),
      caption: String(input.caption || '').trim(),
      channels: input.channels,
      status,
      orgId: input.orgId || null,
      orgLabel: input.orgLabel || null,
      createdByRole: role,
      moderation: null,
      imagePath,
      sentWindows: {},
      sendResults: {},
      createdAt: now,
      updatedAt: now
    }

    const list = loadList()
    list.unshift(flyer)
    saveList(list)
    return publicFlyer(flyer)
  })
}

/**
 * @param {string} id
 * @param {{ action: 'approve'|'reject', note?: string, by: string }} opts
 */
export async function moderateFlyer(id, opts) {
  return withFlyers(() => {
    const list = loadList()
    const i = list.findIndex(f => f.id === id)
    if (i < 0) return null
    const prev = list[i]
    if (prev.status !== 'pending') {
      throw Object.assign(new Error('уже обработан'), { status: 400 })
    }
    const note = String(opts.note || '').trim()
    if (opts.action === 'reject' && !note) {
      throw Object.assign(new Error('укажи причину отклонения'), { status: 400 })
    }
    const now = new Date().toISOString()
    const next = {
      ...prev,
      status: opts.action === 'approve' ? 'scheduled' : 'rejected',
      moderation: {
        by: opts.by,
        at: now,
        note,
        action: opts.action
      },
      updatedAt: now
    }
    list[i] = next
    saveList(list)
    return publicFlyer(next)
  })
}

function mimeExt(mime) {
  if (mime === 'image/png') return '.png'
  if (mime === 'image/webp') return '.webp'
  if (mime === 'image/gif') return '.gif'
  if (mime === 'image/jpeg') return '.jpg'
  return ''
}

/**
 * @param {string} id
 * @param {{
 *   title?: string,
 *   eventDate?: string,
 *   caption?: string,
 *   place?: string,
 *   type?: string,
 *   channels?: string[],
 *   file?: { buffer: Buffer, filename: string, mime: string } | null,
 *   resubmitStatus?: 'pending' | 'scheduled' | null
 * }} input
 */
export async function updateFlyer(id, input) {
  return withFlyers(() => {
    const list = loadList()
    const i = list.findIndex(f => f.id === id)
    if (i < 0) return null
    const prev = list[i]
    if (prev.status === 'sent' || prev.status === 'cancelled') {
      throw Object.assign(new Error('этот флаер уже нельзя править'), { status: 400 })
    }

    const title = input.title !== undefined ? input.title : prev.title
    const eventDate = input.eventDate !== undefined ? input.eventDate : prev.eventDate
    const caption = input.caption !== undefined ? input.caption : prev.caption
    const channels = input.channels !== undefined ? input.channels : prev.channels
    const hasNewFile = Boolean(input.file?.buffer?.length)

    const err = validatePayload({
      title,
      eventDate,
      channels
    })
    if (err) throw Object.assign(new Error(err), { status: 400 })

    if (hasNewFile) {
      const mime = input.file.mime || ''
      const okExt = /\.(jpe?g|png|webp|gif)$/i.test(input.file.filename || '')
      const okMime = ALLOWED_MIME.has(mime)
      if (mime && mime !== 'application/octet-stream' && !okMime) {
        throw Object.assign(new Error('только jpeg/png/webp/gif'), { status: 400 })
      }
      if (!okMime && !okExt) {
        throw Object.assign(new Error('только jpeg/png/webp/gif'), { status: 400 })
      }
    }

    let imagePath = prev.imagePath || null
    if (hasNewFile) {
      try { removeFlyerDir(id) } catch { /* ignore */ }
      const dir = join(FLYERS_FILES, id)
      mkdirSync(dir, { recursive: true })
      const ext = extname(input.file.filename) || mimeExt(input.file.mime) || '.jpg'
      const name = `flyer${ext}`
      writeFileSync(join(dir, name), input.file.buffer)
      imagePath = `data/flyers/${id}/${name}`
    }

    /** @type {Record<string, unknown>} */
    const next = {
      ...prev,
      title: String(title).trim(),
      type: input.type !== undefined ? (input.type || 'other') : prev.type,
      eventDate,
      place: input.place !== undefined ? String(input.place || '').trim() : prev.place,
      caption: String(caption || '').trim(),
      channels,
      imagePath,
      updatedAt: new Date().toISOString()
    }

    if (String(eventDate) !== String(prev.eventDate)) {
      next.sentWindows = {}
      next.sendResults = {}
      if (prev.status === 'sent') next.status = 'scheduled'
    }

    // отклонённый → снова на модерацию / в очередь
    if (prev.status === 'rejected' && input.resubmitStatus) {
      next.status = input.resubmitStatus
      next.moderation = null
    }

    list[i] = next
    saveList(list)
    return publicFlyer(next)
  })
}

export async function cancelFlyer(id) {
  return withFlyers(() => {
    const list = loadList()
    const i = list.findIndex(f => f.id === id)
    if (i < 0) return null
    if (list[i].status === 'sent' || list[i].status === 'cancelled') {
      throw Object.assign(new Error('этот флаер уже нельзя отменить'), { status: 400 })
    }
    list[i] = { ...list[i], status: 'cancelled', updatedAt: new Date().toISOString() }
    saveList(list)
    return publicFlyer(list[i])
  })
}

export async function deleteFlyer(id) {
  return withFlyers(() => {
    const list = loadList()
    const i = list.findIndex(f => f.id === id)
    if (i < 0) return false
    const [removed] = list.splice(i, 1)
    saveList(list)
    try { removeFlyerDir(id) } catch { /* ignore */ }
    return Boolean(removed)
  })
}

/**
 * @param {(opts: { text: string, imagePath: string | null, channels: string[] }) => Promise<Record<string, {ok?: boolean, error?: string}>>} sendFn
 * @param {{ dryRun?: boolean }} [opts]
 */
export async function sendFlyerById(id, window, sendFn, opts = {}) {
  return withFlyers(async () => {
    const list = loadList()
    const i = list.findIndex(f => f.id === id)
    if (i < 0) throw Object.assign(new Error('флаер не найден'), { status: 404 })
    const flyer = list[i]
    if (flyer.status === 'cancelled' || flyer.status === 'rejected') {
      throw Object.assign(new Error('флаер отменён или отклонён'), { status: 400 })
    }
    if (flyer.status === 'pending') {
      throw Object.assign(new Error('флаер ещё на модерации'), { status: 400 })
    }
    if (flyer.status === 'sent') {
      throw Object.assign(new Error('флаер уже отправлен'), { status: 400 })
    }
    if (String(flyer.eventDate || '') < moscowNow().ymd) {
      throw Object.assign(new Error('дата события уже прошла'), { status: 400 })
    }

    const dryRun = Boolean(opts.dryRun)
    const pending = pendingChannels(flyer, window, dryRun)
    if (!pending.length) {
      throw Object.assign(new Error('флаер уже отправлен'), { status: 400 })
    }

    const text = buildFlyerCaption(window, flyer)
    const imageAbs = resolveFlyerImagePath(flyer)
    const imagePath = imageAbs || null

    if (!String(flyer.title || '').trim() && !String(flyer.caption || '').trim() && !imagePath) {
      throw Object.assign(new Error('нечего отправлять'), { status: 400 })
    }

    let attempt
    if (dryRun) {
      attempt = Object.fromEntries(
        pending.map(c => [c, { ok: true, dryRun: true }])
      )
    } else {
      attempt = await sendFn({
        text,
        imagePath,
        channels: pending
      }) || {}
      for (const c of pending) {
        if (!attempt[c]) attempt[c] = { ok: false, error: 'нет результата' }
      }
    }

    const fresh = loadList()
    const fi = fresh.findIndex(f => f.id === id)
    if (fi < 0) throw Object.assign(new Error('флаер не найден'), { status: 404 })
    const current = fresh[fi]

    const merged = { ...(current.sendResults?.[window] || {}), ...attempt }
    const results = Object.fromEntries(
      current.channels.map(c => [c, merged[c] || attempt[c] || { ok: false, error: 'нет результата' }])
    )
    const anyOk = Object.values(attempt).some(r => r?.ok)
    const allOk = current.channels.every(c => channelSettled(merged[c], dryRun) || channelSettledAnywhere({
      ...current,
      sendResults: { ...(current.sendResults || {}), [window]: merged }
    }, c, dryRun))
    const sentWindows = { ...(current.sentWindows || {}) }
    const sendResults = { ...(current.sendResults || {}), [window]: merged }
    const nowIso = new Date().toISOString()
    const today = moscowNow().ymd

    // Автоокна: помечаем только allOk (или dry-run allOk). Partial — без метки, чтобы можно было дожать.
    // Dry-run метка не блокирует боевую отправку позже (см. windowConsumed).
    if (window === 'manual') {
      if (anyOk) {
        sentWindows.manual = [...(sentWindows.manual || []), dryRun ? { at: nowIso, dryRun: true } : nowIso]
      }
      if (allOk) markDueWindows(current, sentWindows, dryRun, nowIso, today)
    } else if (allOk) {
      sentWindows[window] = dryRun ? { at: nowIso, dryRun: true } : nowIso
    }

    let status = current.status
    const d0Done = windowConsumed({ sentWindows }, 'd0', false)
    if (!dryRun && allOk && (window === 'd0' || d0Done || daysUntilEvent(current.eventDate, today) <= 0)) {
      status = 'sent'
    }
    fresh[fi] = {
      ...current,
      sentWindows,
      sendResults,
      status,
      updatedAt: nowIso
    }
    saveList(fresh)

    return {
      ok: anyOk,
      allOk,
      dryRun,
      results,
      flyer: publicFlyer(fresh[fi]),
      text,
      window
    }
  })
}

function dueWindowForFlyer(flyer, today, dryRun) {
  const days = daysUntilEvent(flyer.eventDate, today)
  for (const key of dueAutoWindows(days)) {
    if (windowConsumed(flyer, key, dryRun)) continue
    if (!pendingChannels(flyer, key, dryRun).length) continue
    return key
  }
  return null
}

/**
 * Автоокна на сегодня (МСК): D−7 ловим до D−3, D−3 до дня события, D−0 в день события.
 * Partial без метки окна дожимается на следующем утреннем прогоне.
 * Вызывать после morning pack.
 * @param {(opts: { text: string, imagePath: string | null, channels: string[] }) => Promise<Record<string, {ok?: boolean, error?: string}>>} sendFn
 */
export async function processFlyerWindows(sendFn, opts = {}) {
  const today = moscowNow().ymd
  // Не наследуем SCHEDULE_DRY_RUN — иначе тестовый dry расписания сжигает окна флаеров
  const dryRun = opts.dryRun === true || flyerDryRunEnabled()
  const list = loadList()
  const due = []

  for (const f of list) {
    if (f.status !== 'scheduled') continue
    const key = dueWindowForFlyer(f, today, dryRun)
    if (!key) continue
    due.push({ id: f.id, window: key, days: daysUntilEvent(f.eventDate, today), title: f.title })
  }

  due.sort((a, b) => a.days - b.days || a.title.localeCompare(b.title, 'ru'))

  const outs = []
  for (const item of due) {
    try {
      const out = await sendFlyerById(item.id, item.window, sendFn, { dryRun })
      outs.push({ id: item.id, window: item.window, ...out })
      console.log('[flyers]', item.window, item.title, out.allOk ? 'allOk' : out.ok ? 'partial' : 'fail')
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      console.warn('[flyers]', item.window, item.id, msg)
      outs.push({ id: item.id, window: item.window, ok: false, error: msg })
    }
  }

  return { ok: true, today, count: outs.length, results: outs, dryRun }
}

/**
 * Картинки флаеров с диска — на следующий день после eventDate (МСК) и позже.
 * Метаданные флаера оставляем, imagePath обнуляем. Сиротские папки тоже.
 */
export async function purgeExpiredFlyerImages(todayYmd = moscowNow().ymd) {
  return withFlyers(() => {
    const list = loadList()
    const knownIds = new Set(list.map(f => f.id).filter(Boolean))
    let purged = 0
    let orphans = 0
    let changed = false
    const nowIso = new Date().toISOString()

    for (let i = 0; i < list.length; i++) {
      const f = list[i]
      if (!f?.id) continue
      const dirExists = existsSync(join(FLYERS_FILES, f.id))
      if (!f.imagePath && !dirExists) continue
      if (!flyerImageExpired(f.eventDate, todayYmd)) continue

      try {
        removeFlyerDir(f.id)
      } catch (err) {
        console.warn('[flyers] purge fail', f.id, err instanceof Error ? err.message : err)
        continue
      }

      if (f.imagePath) {
        list[i] = {
          ...f,
          imagePath: null,
          imagePurgedAt: nowIso,
          updatedAt: nowIso
        }
        changed = true
      }
      purged += 1
    }

    try {
      if (existsSync(FLYERS_FILES)) {
        for (const name of readdirSync(FLYERS_FILES)) {
          if (!name || name.startsWith('.') || knownIds.has(name)) continue
          try {
            removeFlyerDir(name)
            orphans += 1
          } catch (err) {
            console.warn('[flyers] orphan purge fail', name, err instanceof Error ? err.message : err)
          }
        }
      }
    } catch (err) {
      console.warn('[flyers] orphan scan fail', err instanceof Error ? err.message : err)
    }

    if (changed) saveList(list)
    return { ok: true, today: todayYmd, purged, orphans }
  })
}

export { FLYERS_FILES }
