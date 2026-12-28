/**
 * Снимки подписчиков TG / MAX / WA.
 * Историю мессенджеры не отдают — прирост только из наших ежедневных точек.
 * Локально WA не коннектим: getWaGroupInfo без ensureWa.
 */
import { resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { moscowNow } from './schedule.mjs'
import { getWaGroupInfo, skipConnect, waitUntilOpen } from './wa.mjs'
import { readJsonFile, writeJsonFile, withLock } from './json-store.mjs'
import { SYSTEM_ACTOR, appendAction, redactLogText } from './action-log.mjs'
import { notifyDev } from './push.mjs'

const __dirname = dirname(fileURLToPath(import.meta.url))
const ROOT = resolve(__dirname, '..')
const STATS_JSON = resolve(ROOT, 'data/subscriber-stats.json')
const MAX_API = 'https://platform-api2.max.ru'
const CHANNELS = ['telegram', 'max', 'whatsapp']
const KEEP_DAYS = 400
const LIVE_TTL_MS = 45_000
const FETCH_MS = 12_000
/** Разово: декабря 2026 ещё не было снимка на 1-е, базу считаем нулём. */
const ZERO_BASELINE_MONTH_START = '2026-12-01'

const MONTHS_RU = [
  '', 'январь', 'февраль', 'март', 'апрель', 'май', 'июнь',
  'июль', 'август', 'сентябрь', 'октябрь', 'ноябрь', 'декабрь'
]

let liveCache = null

function pad(n) {
  return String(n).padStart(2, '0')
}

function parseYmd(ymd) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(ymd || ''))
  if (!m) return null
  return { y: Number(m[1]), m: Number(m[2]), d: Number(m[3]) }
}

function ymdOf(y, m, d) {
  return `${y}-${pad(m)}-${pad(d)}`
}

function daysInMonth(y, m) {
  return new Date(Date.UTC(y, m, 0)).getUTCDate()
}

function monthStartYmd(ymd) {
  const p = parseYmd(ymd)
  return p ? ymdOf(p.y, p.m, 1) : ''
}

function monthEndYmd(ymd) {
  const p = parseYmd(ymd)
  return p ? ymdOf(p.y, p.m, daysInMonth(p.y, p.m)) : ''
}

function shiftMonthStart(ymd, delta) {
  const p = parseYmd(ymd)
  if (!p) return ''
  const idx = p.y * 12 + (p.m - 1) + delta
  const y = Math.floor(idx / 12)
  const m = (idx % 12) + 1
  return ymdOf(y, m, 1)
}

function monthLabel(startYmd) {
  const p = parseYmd(startYmd)
  if (!p) return ''
  return `${MONTHS_RU[p.m] || ''} ${p.y}`.trim()
}

function asCount(value) {
  if (value == null || value === '') return null
  const n = Number(value)
  if (!Number.isFinite(n) || n < 0) return null
  return Math.round(n)
}

function emptyCounts() {
  return { telegram: null, max: null, whatsapp: null }
}

function publicChannel(row) {
  return {
    count: row?.count ?? null,
    error: row?.error || null
  }
}

function netErrorMessage(err) {
  const base = err instanceof Error ? err.message : String(err)
  const cause = err?.cause
  const extra = cause?.code || cause?.message
  const text = extra && extra !== base ? `${base}: ${extra}` : base
  return redactSecrets(text)
}

function redactSecrets(text) {
  return String(text || '')
    .replace(/bot\d+:[A-Za-z0-9_-]+/g, 'bot***')
    .replace(/([?&](?:access_)?token=)[^&\s]+/gi, '$1***')
}

async function fetchJson(url, headers = {}) {
  const ac = new AbortController()
  const timer = setTimeout(() => ac.abort(), FETCH_MS)
  try {
    const res = await fetch(url, { headers, signal: ac.signal })
    const raw = await res.text()
    let data
    try {
      data = JSON.parse(raw)
    } catch {
      data = null
    }
    return { ok: res.ok, status: res.status, data }
  } finally {
    clearTimeout(timer)
  }
}

async function fetchTelegramCount() {
  const token = process.env.TELEGRAM_BOT_TOKEN
  const chatId = process.env.TELEGRAM_CHAT_ID
  if (!token || !chatId) {
    return { count: null, error: 'Telegram не настроен' }
  }
  try {
    const url = `https://api.telegram.org/bot${token}/getChatMemberCount?chat_id=${encodeURIComponent(chatId)}`
    const { ok, status, data } = await fetchJson(url)
    const count = asCount(data?.result)
    if (!ok || !data?.ok || count == null) {
      return { count: null, error: redactSecrets(data?.description || `Telegram HTTP ${status}`) }
    }
    return { count, error: null }
  } catch (err) {
    return { count: null, error: netErrorMessage(err) }
  }
}

async function fetchMaxCount() {
  const token = process.env.MAX_BOT_TOKEN
  const chatId = process.env.MAX_CHAT_ID
  if (!token || !chatId) {
    return { count: null, error: 'MAX не настроен' }
  }
  try {
    const url = `${MAX_API}/chats/${encodeURIComponent(chatId)}`
    const { ok, status, data } = await fetchJson(url, { Authorization: token })
    const count = asCount(data?.participants_count)
    if (!ok || count == null) {
      const raw = data?.message || data?.error || `MAX HTTP ${status}`
      return { count: null, error: redactSecrets(typeof raw === 'string' ? raw : `MAX HTTP ${status}`) }
    }
    return { count, error: null }
  } catch (err) {
    return { count: null, error: netErrorMessage(err) }
  }
}

async function fetchWaCount() {
  if (skipConnect()) {
    return { count: null, error: 'сессия не поднята' }
  }
  try {
    const info = await getWaGroupInfo()
    const count = asCount(info?.size)
    if (count == null) {
      return { count: null, error: 'нет размера группы' }
    }
    return { count, error: null }
  } catch (err) {
    return { count: null, error: netErrorMessage(err) }
  }
}

export async function collectLiveCounts({ force = false } = {}) {
  if (!force && liveCache && Date.now() - liveCache.at < LIVE_TTL_MS) {
    return liveCache.value
  }
  const [telegram, max, whatsapp] = await Promise.all([
    fetchTelegramCount(),
    fetchMaxCount(),
    fetchWaCount()
  ])
  const value = {
    telegram,
    max,
    whatsapp,
    fetchedAt: new Date().toISOString()
  }
  liveCache = { at: Date.now(), value }
  return value
}

function loadStore() {
  const raw = readJsonFile(STATS_JSON, { snapshots: [] })
  const snapshots = Array.isArray(raw?.snapshots) ? raw.snapshots : []
  return {
    snapshots: snapshots
      .filter(row => parseYmd(row?.ymd))
      .map(row => ({
        ymd: row.ymd,
        telegram: asCount(row.telegram),
        max: asCount(row.max),
        whatsapp: asCount(row.whatsapp),
        at: row.at || null
      }))
      .sort((a, b) => a.ymd.localeCompare(b.ymd))
  }
}

function prune(snapshots) {
  if (snapshots.length <= KEEP_DAYS) return snapshots
  return snapshots.slice(snapshots.length - KEEP_DAYS)
}

function mergeToday(prev, live) {
  const next = { ...emptyCounts(), ...(prev || {}) }
  for (const key of CHANNELS) {
    const count = asCount(live?.[key]?.count)
    if (count != null) next[key] = count
    else if (next[key] == null) next[key] = null
  }
  return next
}

export async function recordSnapshot(live, ymd = moscowNow().ymd) {
  return withLock(STATS_JSON, () => {
    const store = loadStore()
    const idx = store.snapshots.findIndex(row => row.ymd === ymd)
    const prev = idx >= 0 ? store.snapshots[idx] : null
    const merged = mergeToday(prev, live)
    const row = { ymd, ...merged, at: new Date().toISOString() }
    if (idx >= 0) store.snapshots[idx] = row
    else store.snapshots.push(row)
    store.snapshots.sort((a, b) => a.ymd.localeCompare(b.ymd))
    store.snapshots = prune(store.snapshots)
    writeJsonFile(STATS_JSON, store)
    return row
  })
}

function snapshotsInRange(snapshots, fromYmd, toYmd) {
  return snapshots.filter(row => row.ymd >= fromYmd && row.ymd <= toYmd)
}

function firstKnown(rows, key) {
  return rows.find(row => asCount(row?.[key]) != null) || null
}

function lastKnown(rows, key) {
  for (let i = rows.length - 1; i >= 0; i -= 1) {
    if (asCount(rows[i]?.[key]) != null) return rows[i]
  }
  return null
}

function channelDelta(from, to) {
  const start = asCount(from)
  const end = asCount(to)
  if (start == null || end == null) {
    return { from: start, to: end, delta: null, missing: true }
  }
  return { from: start, to: end, delta: end - start, missing: false }
}

function growthBlock({
  label,
  startYmd,
  periodEndYmd,
  fromYmd,
  toYmd,
  channels,
  incomplete,
  missing
}) {
  return {
    label,
    startYmd,
    periodEndYmd: periodEndYmd || null,
    fromYmd: fromYmd || null,
    toYmd: toYmd || null,
    incomplete: Boolean(incomplete),
    missing: Boolean(missing),
    channels
  }
}

function liveCountsMap(live) {
  return {
    telegram: asCount(live.telegram?.count),
    max: asCount(live.max?.count),
    whatsapp: asCount(live.whatsapp?.count)
  }
}

function usesZeroBaseline(startYmd) {
  return startYmd === ZERO_BASELINE_MONTH_START
}

function sortSnapshots(snapshots) {
  return [...(Array.isArray(snapshots) ? snapshots : [])]
    .filter(row => parseYmd(row?.ymd))
    .sort((a, b) => a.ymd.localeCompare(b.ymd))
}

export function buildGrowth(snapshots, live, todayYmd = moscowNow().ymd) {
  const currentStart = monthStartYmd(todayYmd)
  const prevStart = shiftMonthStart(todayYmd, -1)
  const prevEnd = monthEndYmd(prevStart)
  const liveMap = liveCountsMap(live)
  snapshots = sortSnapshots(snapshots)

  const currentRows = snapshotsInRange(snapshots, currentStart, todayYmd)
  const currentChannels = {}
  let currentFrom = null
  if (usesZeroBaseline(currentStart)) {
    currentFrom = currentStart
    for (const key of CHANNELS) {
      currentChannels[key] = channelDelta(0, liveMap[key])
    }
  } else {
    for (const key of CHANNELS) {
      const base = firstKnown(currentRows, key)
      currentChannels[key] = channelDelta(base?.[key], liveMap[key])
      if (base && (!currentFrom || base.ymd < currentFrom)) currentFrom = base.ymd
    }
  }
  const current = growthBlock({
    label: monthLabel(currentStart),
    startYmd: currentStart,
    periodEndYmd: todayYmd,
    fromYmd: currentFrom,
    toYmd: todayYmd,
    channels: currentChannels,
    incomplete: Boolean(currentFrom && currentFrom !== currentStart),
    // Декабрьская база — ноль, снимок на 1-е не нужен. Нет live → каналы «нет данных», не «снимков нет».
    missing: usesZeroBaseline(currentStart) ? false : !currentFrom
  })

  const prevRows = snapshotsInRange(snapshots, prevStart, prevEnd)
  const previousChannels = {}
  let prevFrom = null
  let prevTo = null
  let previousHasPair = false
  if (usesZeroBaseline(prevStart)) {
    prevFrom = prevStart
    for (const key of CHANNELS) {
      const last = lastKnown(prevRows, key)
      previousChannels[key] = last
        ? channelDelta(0, last[key])
        : { from: 0, to: null, delta: null, missing: true }
      if (last && (!prevTo || last.ymd > prevTo)) prevTo = last.ymd
      if (last) previousHasPair = true
    }
  } else {
    for (const key of CHANNELS) {
      const base = firstKnown(prevRows, key)
      const last = lastKnown(prevRows, key)
      const paired = Boolean(base && last && base.ymd !== last.ymd)
      previousChannels[key] = paired
        ? channelDelta(base[key], last[key])
        : { from: asCount(base?.[key]), to: asCount(last?.[key]), delta: null, missing: true }
      if (base && (!prevFrom || base.ymd < prevFrom)) prevFrom = base.ymd
      if (last && (!prevTo || last.ymd > prevTo)) prevTo = last.ymd
      if (paired) previousHasPair = true
    }
  }
  const previous = growthBlock({
    label: monthLabel(prevStart),
    startYmd: prevStart,
    periodEndYmd: prevEnd,
    fromYmd: prevFrom,
    toYmd: prevTo,
    channels: previousChannels,
    incomplete: Boolean(
      previousHasPair && (prevFrom !== prevStart || prevTo !== prevEnd)
    ),
    missing: !previousHasPair
  })

  return { current, previous }
}

export async function getSubscriberStats({ force = false } = {}) {
  const live = await collectLiveCounts({ force })
  try {
    await recordSnapshot(live)
  } catch (err) {
    const error = err instanceof Error ? err.message : String(err)
    console.warn('[stats] snapshot write failed', error)
    reportSnapshotFail(error)
  }
  let snapshots = []
  try {
    snapshots = loadStore().snapshots
  } catch (err) {
    console.warn('[stats] snapshot read failed', err instanceof Error ? err.message : err)
  }
  const today = moscowNow().ymd
  return {
    today,
    live: {
      telegram: publicChannel(live.telegram),
      max: publicChannel(live.max),
      whatsapp: publicChannel(live.whatsapp),
      fetchedAt: live.fetchedAt
    },
    growth: buildGrowth(snapshots, live, today)
  }
}

function statsCronAllowed() {
  if (process.env.STATS_CRON_DISABLE === '1') return false
  if (process.env.STATS_CRON_ALLOW === '1') return true
  if (process.env.NODE_ENV === 'production' || process.env.WA_PROFILE === 'prod') return true
  return false
}

function snapshotReasonLabel(reason) {
  if (reason === 'startup') return 'старт'
  if (reason === 'cron') return 'крон'
  return String(reason || 'снимок')
}

function snapshotCountsText(row) {
  return `TG ${row?.telegram ?? '—'} · MAX ${row?.max ?? '—'} · WA ${row?.whatsapp ?? '—'}`
}

const SNAPSHOT_FAIL_DEBOUNCE_MS = 10 * 60_000
let lastSnapshotOkKey = ''
let lastSnapshotFail = { ymd: '', error: '', at: 0, pushed: false }

function snapshotOkLogKey(reason, row) {
  return `${reason}|${row?.ymd || ''}|${row?.telegram ?? ''}|${row?.max ?? ''}|${row?.whatsapp ?? ''}`
}

function logSnapshotOk(reason, row) {
  const key = snapshotOkLogKey(reason, row)
  if (lastSnapshotOkKey === key) return
  lastSnapshotOkKey = key
  lastSnapshotFail = { ymd: '', error: '', at: 0, pushed: false }
  appendAction({
    actor: SYSTEM_ACTOR,
    action: 'stats.snapshot',
    outcome: 'ok',
    message: `снимок статистики · ${snapshotReasonLabel(reason)} · ${snapshotCountsText(row)}`
  }).catch(() => {})
}

function reportSnapshotFail(error) {
  const ymd = moscowNow().ymd
  const now = Date.now()
  const same =
    lastSnapshotFail.ymd === ymd &&
    lastSnapshotFail.error === error &&
    now - lastSnapshotFail.at < SNAPSHOT_FAIL_DEBOUNCE_MS
  lastSnapshotOkKey = ''
  if (same) return
  const push = !(lastSnapshotFail.ymd === ymd && lastSnapshotFail.pushed)
  lastSnapshotFail = { ymd, error, at: now, pushed: true }
  appendAction({
    actor: SYSTEM_ACTOR,
    action: 'stats.snapshot',
    outcome: 'fail',
    message: 'снимок статистики не записался',
    error
  }).catch(() => {})
  if (!push) return
  notifyDev({
    title: 'Статистика: снимок не записался',
    body: redactLogText(error).slice(0, 180),
    url: '/logs',
    tag: `stats-snapshot-${ymd}`
  }).catch(() => {})
}

export async function snapshotSubscribers(reason = 'manual') {
  try {
    const live = await collectLiveCounts({ force: true })
    const row = await recordSnapshot(live)
    console.log(
      `[stats] ${reason}`,
      row.ymd,
      'tg=', row.telegram ?? '—',
      'max=', row.max ?? '—',
      'wa=', row.whatsapp ?? '—'
    )
    logSnapshotOk(reason, row)
    return row
  } catch (err) {
    const error = err instanceof Error ? err.message : String(err)
    console.warn('[stats] snapshot failed', error)
    reportSnapshotFail(error)
    return null
  }
}

async function waitForWaIfNeeded() {
  if (skipConnect()) return
  try {
    await waitUntilOpen(60_000)
  } catch (err) {
    console.warn('[stats] WA ещё не open:', err instanceof Error ? err.message : err)
  }
}

/** Снимок около 00:05 Europe/Moscow, раз в сутки. */
export function startStatsCron() {
  waitForWaIfNeeded()
    .then(() => snapshotSubscribers('startup'))
    .catch(() => {})
  if (!statsCronAllowed()) {
    console.log('[stats] cron disabled (local profile — set STATS_CRON_ALLOW=1 to enable)')
    return
  }
  let lastFiredYmd = ''
  let cronBusy = false
  let nextTryAt = 0
  console.log('[stats] cron 00:05 Europe/Moscow')
  setInterval(() => {
    const now = moscowNow()
    const nowMin = now.hour * 60 + now.minute
    if (nowMin < 5 || nowMin >= 5 + 120) return
    if (cronBusy || lastFiredYmd === now.ymd || Date.now() < nextTryAt) return
    cronBusy = true
    waitForWaIfNeeded()
      .then(() => snapshotSubscribers('cron'))
      .then((row) => {
        if (!row) {
          nextTryAt = Date.now() + 60_000
          return
        }
        if (!skipConnect() && row.whatsapp == null) {
          nextTryAt = Date.now() + 60_000
          return
        }
        lastFiredYmd = now.ymd
      })
      .catch(() => {
        nextTryAt = Date.now() + 60_000
      })
      .finally(() => {
        cronBusy = false
      })
  }, 15_000)
}
