/**
 * Журнал действий и ошибок. Секреты, токены и внутрянка чатов сюда не пишем.
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { moscowNow } from './schedule.mjs'
import { withLock } from './json-store.mjs'

const __dirname = dirname(fileURLToPath(import.meta.url))
const ROOT = resolve(__dirname, '..')
const LOG_JSONL = resolve(ROOT, 'data/action-log.jsonl')
const KEEP_LINES = 5000
const KEEP_DAYS = 30
const LOGIN_DEBOUNCE_MS = 30 * 60_000
const DENY_DEBOUNCE_MS = 10 * 60_000

const loginSeen = new Map()
const denySeen = new Map()

export const SYSTEM_ACTOR = { role: 'system', orgId: 'system', label: 'система' }

export function actorFrom(principal) {
  if (!principal) return { role: 'anon', orgId: '', label: 'аноним' }
  return {
    role: String(principal.role || ''),
    orgId: String(principal.orgId || ''),
    label: String(principal.label || principal.orgId || 'пользователь')
  }
}

export function redactLogText(text) {
  return String(text || '')
    .replace(/bot\d+:[A-Za-z0-9_-]+/g, 'bot***')
    .replace(/([?&](?:access_)?token=)[^&\s]+/gi, '$1***')
    .replace(/\bBearer\s+\S+/gi, 'Bearer ***')
    .replace(/\bm52_[A-Za-z0-9_-]+/g, 'm52_***')
    .replace(/\bгруппе\s+[\w.-]+@g\.us\b/gi, 'группе WhatsApp')
    .replace(/\b[\w.-]+@g\.us\b/gi, 'группа')
    .replace(/\b-?\d{5,}@(?:s\.whatsapp\.net|lid)\b/gi, 'контакт')
    .replace(/-100\d{6,}/g, 'чат')
    .slice(0, 400)
}

function clip(text, max = 180) {
  const s = String(text || '').replace(/\s+/g, ' ').trim()
  if (s.length <= max) return s
  return `${s.slice(0, max - 1)}…`
}

function pruneLines(lines) {
  const cutoff = Date.now() - KEEP_DAYS * 24 * 60 * 60_000
  const kept = []
  for (const line of lines) {
    if (!line.trim()) continue
    try {
      const row = JSON.parse(line)
      const t = Date.parse(row?.at || '')
      if (Number.isFinite(t) && t < cutoff) continue
      kept.push(line)
    } catch {
      /* битую строку выкидываем */
    }
  }
  return kept.length > KEEP_LINES ? kept.slice(kept.length - KEEP_LINES) : kept
}

function readLines() {
  if (!existsSync(LOG_JSONL)) return []
  return readFileSync(LOG_JSONL, 'utf8').split('\n')
}

function persistLines(lines) {
  mkdirSync(dirname(LOG_JSONL), { recursive: true })
  const tmp = `${LOG_JSONL}.${process.pid}.${Date.now()}.tmp`
  try {
    writeFileSync(tmp, lines.length ? `${lines.join('\n')}\n` : '', 'utf8')
    renameSync(tmp, LOG_JSONL)
  } catch (err) {
    try { unlinkSync(tmp) } catch { /* ignore */ }
    throw err
  }
}

export async function appendAction(entry) {
  const now = moscowNow()
  const row = {
    id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
    at: new Date().toISOString(),
    ymd: now.ymd,
    actor: entry.actor || SYSTEM_ACTOR,
    action: String(entry.action || 'event'),
    outcome: entry.outcome === 'fail' || entry.outcome === 'partial' ? entry.outcome : 'ok',
    message: redactLogText(entry.message || ''),
    error: entry.error ? redactLogText(entry.error) : null
  }
  return withLock(LOG_JSONL, () => {
    mkdirSync(dirname(LOG_JSONL), { recursive: true })
    appendFileSync(LOG_JSONL, `${JSON.stringify(row)}\n`, 'utf8')
    const raw = readLines().filter(l => l.trim())
    const pruned = pruneLines(raw)
    if (pruned.length !== raw.length) persistLines(pruned)
    return row
  })
}

function actorKeyOf(actor) {
  return `${actor.role || ''}:${actor.orgId || ''}`.toLowerCase()
}

export function listActions({ errors = false, q = '', who = '', limit = 200 } = {}) {
  const needle = String(q || '').trim().toLowerCase()
  const whoNeedle = String(who || '').trim().toLowerCase()
  const cap = Math.min(500, Math.max(1, Number(limit) || 200))
  const items = []
  const actors = new Map()
  const rows = []
  const lines = pruneLines(readLines())
  for (const line of lines) {
    try {
      rows.push(JSON.parse(line))
    } catch {
      /* битую строку пропускаем */
    }
  }
  for (const row of rows) {
    const actor = row.actor || SYSTEM_ACTOR
    const actorKey = actorKeyOf(actor)
    if (!actors.has(actorKey)) {
      actors.set(actorKey, { key: actorKey, label: actor.label || actorKey, role: actor.role })
    }
  }
  for (let i = rows.length - 1; i >= 0; i -= 1) {
    const row = rows[i]
    const actor = row.actor || SYSTEM_ACTOR
    const actorKey = actorKeyOf(actor)
    if (errors && row.outcome === 'ok') continue
    if (whoNeedle && actorKey !== whoNeedle && String(actor.label || '').toLowerCase() !== whoNeedle) continue
    if (needle) {
      const hay = `${row.action} ${row.message} ${row.error || ''} ${actor.label} ${actor.role}`.toLowerCase()
      if (!hay.includes(needle)) continue
    }
    items.push(row)
    if (items.length >= cap) break
  }
  return {
    items,
    actors: [...actors.values()].sort((a, b) => a.label.localeCompare(b.label, 'ru'))
  }
}

export function shouldLogLogin(principal) {
  const key = `${principal?.role || ''}:${principal?.orgId || ''}`
  const prev = loginSeen.get(key) || 0
  if (Date.now() - prev < LOGIN_DEBOUNCE_MS) return false
  loginSeen.set(key, Date.now())
  return true
}

export function shouldLogDeny(ip) {
  const key = String(ip || 'unknown')
  const prev = denySeen.get(key) || 0
  if (Date.now() - prev < DENY_DEBOUNCE_MS) return false
  denySeen.set(key, Date.now())
  return true
}

function isTrustedProxy(addr) {
  const ip = String(addr || '')
  return ip === '127.0.0.1'
    || ip === '::1'
    || ip === '::ffff:127.0.0.1'
    || ip.startsWith('10.')
    || ip.startsWith('192.168.')
    || /^172\.(1[6-9]|2\d|3[0-1])\./.test(ip)
    || ip.startsWith('::ffff:10.')
    || ip.startsWith('::ffff:192.168.')
    || /^::ffff:172\.(1[6-9]|2\d|3[0-1])\./.test(ip)
}

export function clientIp(req) {
  const remote = req?.socket?.remoteAddress || ''
  if (isTrustedProxy(remote)) {
    const real = String(req?.headers?.['x-real-ip'] || '').trim()
    if (real) return real
    const parts = String(req?.headers?.['x-forwarded-for'] || '')
      .split(',')
      .map(s => s.trim())
      .filter(Boolean)
    if (parts.length) return parts[parts.length - 1]
  }
  return remote || 'unknown'
}

const CHANNEL_LABEL = { telegram: 'Telegram', max: 'MAX', whatsapp: 'WhatsApp' }
const PART_LABEL = { meditation: 'медитация', schedule: 'расписание' }

export function summarizeSendResults(results) {
  if (!results || typeof results !== 'object') return ''
  const nested = 'meditation' in results || 'schedule' in results
  const parts = nested ? ['meditation', 'schedule'] : [null]
  const bits = []
  for (const part of parts) {
    const row = part ? results[part] : results
    if (!row || typeof row !== 'object') continue
    for (const [ch, r] of Object.entries(row)) {
      const name = CHANNEL_LABEL[ch] || ch
      const where = part ? `${name} · ${PART_LABEL[part] || part}` : name
      if (r && typeof r === 'object' && r.ok) bits.push(`${where}: ок`)
      else {
        const err = r && typeof r === 'object' ? (r.error || 'ошибка') : 'ошибка'
        bits.push(`${where}: ${err}`)
      }
    }
  }
  return clip(bits.join('; '), 360)
}

export function shortText(text, max = 80) {
  return clip(text, max)
}
