/**
 * Реестр токенов входа.
 * Роли: member | digital | mailer | site_admin
 * Источник: MAILING_TOKEN_<ORGID>=... или MAILING_TOKENS_JSON.
 */
import { randomBytes } from 'node:crypto'

/** @typedef {'member'|'digital'|'mailer'|'site_admin'} AuthRole */
/** @typedef {'group'|'committee'|'staff'} OrgType */
/** @typedef {{ token: string, role: AuthRole, orgType: OrgType, orgId: string, label: string }} AuthPrincipal */

/**
 * Digital = всё; mailer = рассылка; site_admin = только чат сайту;
 * member = группы/комитеты.
 */
export const ORG_CATALOG = [
  { orgType: 'staff', orgId: 'digital', label: 'Digital (КИТ)', role: 'digital' },
  { orgType: 'staff', orgId: 'mailer', label: 'Рассыльщик', role: 'mailer' },
  { orgType: 'staff', orgId: 'site-admin', label: 'Админ сайта', role: 'site_admin' },
  { orgType: 'committee', orgId: 'mko', label: 'МКО', role: 'member' },
  { orgType: 'committee', orgId: 'litkom', label: 'Литком М52', role: 'member' },
  { orgType: 'committee', orgId: 'pso', label: 'ПСО', role: 'member' },
  { orgType: 'committee', orgId: 'rs', label: 'РС', role: 'member' },
  { orgType: 'committee', orgId: 'bu', label: 'БУ', role: 'member' },
  { orgType: 'group', orgId: 'antey', label: 'Антей', role: 'member' },
  { orgType: 'group', orgId: 'belyi-den', label: 'Белый день', role: 'member' },
  { orgType: 'group', orgId: 'vozrozhdenie-gorodets', label: 'Возрождение (Городец)', role: 'member' },
  { orgType: 'group', orgId: 'vybor', label: 'Выбор', role: 'member' },
  { orgType: 'group', orgId: 'dvenashka', label: 'Двенашка', role: 'member' },
  { orgType: 'group', orgId: 'iskra-arzamas', label: 'Искра (Арзамас)', role: 'member' },
  { orgType: 'group', orgId: 'istok', label: 'Исток', role: 'member' },
  { orgType: 'group', orgId: 'istok-midnight', label: 'Исток Midnight', role: 'member' },
  { orgType: 'group', orgId: 'kanatka-bor', label: 'Канатка (Бор)', role: 'member' },
  { orgType: 'group', orgId: 'kuba', label: 'Куба', role: 'member' },
  { orgType: 'group', orgId: 'meteor', label: 'Метеор', role: 'member' },
  { orgType: 'group', orgId: 'nadezhda-kstovo', label: 'Надежда (Кстово)', role: 'member' },
  { orgType: 'group', orgId: 'na-beregu-zavolzhe', label: 'NA Берегу (Заволжье)', role: 'member' },
  { orgType: 'group', orgId: 'novaia', label: 'Новая', role: 'member' },
  { orgType: 'group', orgId: 'old-school', label: 'Old School', role: 'member' },
  { orgType: 'group', orgId: 'segodnya', label: 'Сегодня', role: 'member' },
  { orgType: 'group', orgId: 'segodnya-nochyu', label: 'Сегодня Ночью', role: 'member' },
  { orgType: 'group', orgId: 'feniks-dzerzhinsk', label: 'Феникс (Дзержинск)', role: 'member' },
  { orgType: 'group', orgId: 'chistye-sarov', label: 'Чистые (Саров)', role: 'member' },
  { orgType: 'group', orgId: 'yuzhnaya', label: 'Южная', role: 'member' },
  { orgType: 'group', orgId: 'utro-online', label: 'Утро Online', role: 'member' },
  { orgType: 'group', orgId: 'vecher-online', label: 'Вечер Online', role: 'member' }
]

function envKeyForOrgId(orgId) {
  return `MAILING_TOKEN_${String(orgId).toUpperCase().replace(/-/g, '_')}`
}

/** @param {string} raw */
function normalizeRole(raw) {
  const r = String(raw || '').trim()
  if (r === 'operator' || r === 'digital') return 'digital'
  if (r === 'mailer') return 'mailer'
  if (r === 'site_admin' || r === 'site-admin') return 'site_admin'
  return 'member'
}

/** @type {Map<string, AuthPrincipal>|null} */
let byToken = null

function rebuild() {
  /** @type {Map<string, AuthPrincipal>} */
  const map = new Map()

  const rawJson = String(process.env.MAILING_TOKENS_JSON || '').trim()
  if (rawJson) {
    try {
      const arr = JSON.parse(rawJson)
      if (Array.isArray(arr)) {
        for (const row of arr) {
          const token = String(row.token || '').trim()
          if (!token) continue
          const orgType = row.orgType === 'committee' || row.orgType === 'staff'
            ? row.orgType
            : 'group'
          map.set(token, {
            token,
            role: normalizeRole(row.role),
            orgType,
            orgId: String(row.orgId || '').trim(),
            label: String(row.label || row.orgId || '').trim()
          })
        }
      }
    } catch (err) {
      console.warn('[auth] MAILING_TOKENS_JSON parse error', err instanceof Error ? err.message : err)
    }
  }

  for (const org of ORG_CATALOG) {
    const token = String(process.env[envKeyForOrgId(org.orgId)] || '').trim()
    if (!token) continue
    map.set(token, {
      token,
      role: org.role,
      orgType: org.orgType,
      orgId: org.orgId,
      label: org.label
    })
  }

  byToken = map
  return map
}

export function getAuthRegistry() {
  if (!byToken) rebuild()
  return byToken
}

export function reloadAuthRegistry() {
  byToken = null
  return getAuthRegistry()
}

export function authRegistrySize() {
  return getAuthRegistry().size
}

export function publicPrincipal(p) {
  if (!p) return null
  return {
    role: p.role,
    orgType: p.orgType,
    orgId: p.orgId,
    label: p.label
  }
}

export function resolveToken(raw) {
  const token = String(raw || '').trim()
  if (!token) return null
  return getAuthRegistry().get(token) || null
}

export function extractBearer(req) {
  const h = req.headers?.authorization || req.headers?.Authorization || ''
  const m = /^Bearer\s+(.+)$/i.exec(String(h))
  if (m) return m[1].trim()
  const x = req.headers?.['x-mailing-token']
  if (x) return String(x).trim()
  try {
    const u = new URL(req.url || '/', 'http://local')
    const q = u.searchParams.get('token')
    if (q) return q.trim()
  } catch { /* ignore */ }
  return ''
}

export function canMail(role) {
  return role === 'digital' || role === 'mailer'
}

export function canSiteAdmin(role) {
  return role === 'digital' || role === 'site_admin'
}

/**
 * @returns {AuthPrincipal|null}
 */
export function requireAuth(req, res, json) {
  const principal = resolveToken(extractBearer(req))
  if (!principal) {
    json(res, 401, { ok: false, error: 'нужен токен входа' })
    return null
  }
  return principal
}

/**
 * @param {AuthRole|AuthRole[]} roles
 */
export function requireRole(req, res, json, roles) {
  const principal = requireAuth(req, res, json)
  if (!principal) return null
  const allowed = Array.isArray(roles) ? roles : [roles]
  if (!allowed.includes(principal.role)) {
    json(res, 403, { ok: false, error: 'недостаточно прав' })
    return null
  }
  return principal
}

export function mintToken(orgId) {
  const suffix = randomBytes(16).toString('base64url')
  return `m52_${orgId}_${suffix}`
}

export function envKeyName(orgId) {
  return envKeyForOrgId(orgId)
}
