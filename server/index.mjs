#!/usr/bin/env node
/**
 * API рассылки. Вход по токену группы/комитета (см. server/auth.mjs).
 * Токены мессенджеров только в .env на сервере.
 */
import { createServer } from 'node:http'
import { readFileSync, existsSync } from 'node:fs'
import { resolve, dirname, extname } from 'node:path'
import { fileURLToPath } from 'node:url'
import QRCode from 'qrcode'
import { loadEnv } from './load-env.mjs'
import {
  canMail,
  extractBearer,
  publicPrincipal,
  requireAuth,
  requireRole,
  resolveToken
} from './auth.mjs'
import {
  buildDigest,
  getScheduleStatus,
  moscowNow,
  recordScheduleLaunchFailure,
  markCronDayDone,
  sendMorningPack,
  startScheduleCron,
  withMorningPackLock
} from './schedule.mjs'
import { buildMeditation } from './meditation.mjs'
import {
  cancelFlyer,
  createFlyer,
  deleteFlyer,
  flyerDryRunEnabled,
  getFlyer,
  getFlyerRaw,
  listFlyers,
  moderateFlyer,
  processFlyerWindows,
  purgeExpiredFlyerImages,
  resolveFlyerImagePath,
  sendFlyerById,
  updateFlyer
} from './flyers.mjs'
import {
  createUrgentProposal,
  listUrgentProposals,
  moderateUrgent,
  updateUrgentProposal
} from './urgent.mjs'
import {
  getVapidPublicKey,
  isWebPushConfigured,
  notifyFlyerStatus,
  notifyMorningPackFailure,
  notifyNewFlyerProposal,
  notifySiteChatDone,
  notifySiteChatRejected,
  notifySiteChatNewMessage,
  notifySiteChatReply,
  notifyUrgentStatus,
  notifyDev,
  removePushSubscription,
  upsertPushSubscription
} from './push.mjs'
import {
  SYSTEM_ACTOR,
  actorFrom,
  appendAction,
  clientIp,
  listActions,
  redactLogText,
  shortText,
  shouldLogDeny,
  shouldLogLogin,
  summarizeSendResults
} from './action-log.mjs'
import { parseMultipart, parseMultipartFiles } from './multipart.mjs'
import {
  addMessage as addSiteMessage,
  canAccessChatFile,
  canAccessThread,
  deleteMessage as deleteSiteMessage,
  ensureThread,
  getThread,
  listMessages as listSiteMessages,
  listThreads as listSiteThreads,
  markThreadRead as markSiteThreadRead,
  resolveChatFilePath,
  setMessageDone,
  setMessageRejected
} from './site-chats.mjs'
import { ensureWa, getWaGroupInfo, getWaQr, getWaStatus, sendWaImage, sendWaText, skipConnect } from './wa.mjs'
import { publicSendResults } from './public-results.mjs'
import { withOrgPrefix } from './org-prefix.mjs'
import { getSubscriberStats, startStatsCron } from './stats.mjs'
import { LOGIN_LIMIT, SEND_LIMIT, URGENT_LIMIT, clearHits, hit, tooMany } from './rate-limit.mjs'
import { applySecurityHeaders, assertMaxUploadUrl } from './http-safe.mjs'
import { imageContentType } from './image-guard.mjs'

const __dirname = dirname(fileURLToPath(import.meta.url))
const ROOT = resolve(__dirname, '..')

loadEnv(resolve(ROOT, '.env'))

const PORT = Number(process.env.PORT || 3012)
const HOST = process.env.HOST || '127.0.0.1'
const MAX_API = 'https://platform-api2.max.ru'

function json(res, status, body) {
  const raw = JSON.stringify(body)
  res.writeHead(status, applySecurityHeaders({
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(raw)
  }))
  res.end(raw)
}

async function writeLog(entry) {
  try {
    return await appendAction(entry)
  } catch (err) {
    console.warn('[logs] write failed', err instanceof Error ? err.message : err)
    return null
  }
}

async function alertDevError({ title, body, tag, url = '/logs', dryRun = false }) {
  if (dryRun) return
  try {
    const out = await notifyDev({
      title,
      body: redactLogText(body).slice(0, 180),
      url,
      tag: tag || 'dev-error'
    })
    if (!out?.skipped) {
      console.log('[push] dev error', out?.sent ?? 0, 'sent,', out?.failed ?? 0, 'failed')
    }
  } catch (err) {
    console.warn('[push] dev error notify', err instanceof Error ? err.message : err)
  }
}

function sendOutcome(allOk, anyOk) {
  if (allOk) return 'ok'
  if (anyOk) return 'partial'
  return 'fail'
}

function parseJsonBody(raw) {
  if (!raw) return {}
  try {
    const body = JSON.parse(raw)
    return body && typeof body === 'object' ? body : {}
  } catch {
    throw Object.assign(new Error('кривой json'), { status: 400 })
  }
}

function publicScheduleStatus() {
  const status = getScheduleStatus()
  return { ...status, results: publicSendResults(status.results) }
}

function readBody(req) {
  return new Promise((resolveBody, reject) => {
    const chunks = []
    let size = 0
    req.on('data', (c) => {
      size += c.length
      if (size > 64_000) {
        reject(Object.assign(new Error('слишком большой запрос'), { status: 413 }))
        return
      }
      chunks.push(c)
    })
    req.on('end', () => resolveBody(Buffer.concat(chunks).toString('utf8')))
    req.on('error', reject)
  })
}

/** Рассылка: digital | mailer | dev */
function requireMail(req, res) {
  return requireRole(req, res, json, ['digital', 'mailer', 'dev'])
}

/** Участник рассылки (не site_admin) */
function requireMailParticipant(req, res) {
  return requireRole(req, res, json, ['digital', 'mailer', 'member', 'dev'])
}

/** Чат админу сайта */
function requireSiteChat(req, res) {
  return requireRole(req, res, json, ['digital', 'site_admin', 'member', 'dev'])
}

function requireSiteAdmin(req, res) {
  return requireRole(req, res, json, ['digital', 'site_admin', 'dev'])
}

function requireDigital(req, res) {
  return requireRole(req, res, json, ['digital', 'dev'])
}

function requireDev(req, res) {
  return requireRole(req, res, json, ['dev'])
}

function publicChannel(ch, role) {
  if (role === 'dev') return ch
  return {
    id: ch.id,
    name: ch.name,
    short: ch.short,
    status: ch.status,
    link: ch.link || null
  }
}

function siteChatFrom(role) {
  if (role === 'member') return 'member'
  if (role === 'digital') return 'digital'
  if (role === 'dev') return 'dev'
  return 'site_admin'
}

function requireAny(req, res) {
  return requireAuth(req, res, json)
}

function netErrorMessage(err) {
  const base = err instanceof Error ? err.message : String(err)
  const cause = err?.cause
  const extra = cause?.code || cause?.message
  return extra && extra !== base ? `${base}: ${extra}` : base
}

async function sendMax(text, { format } = {}) {
  const token = process.env.MAX_BOT_TOKEN
  const chatId = process.env.MAX_CHAT_ID
  if (!token || !chatId) {
    return { ok: false, error: 'MAX не настроен (MAX_BOT_TOKEN / MAX_CHAT_ID)' }
  }

  try {
    const url = `${MAX_API}/messages?chat_id=${encodeURIComponent(chatId)}`
    const body = { text }
    if (format) body.format = format
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        Authorization: token,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(body)
    })
    const raw = await res.text()
    let data
    try {
      data = JSON.parse(raw)
    } catch {
      data = { raw }
    }
    if (!res.ok) {
      return { ok: false, error: `MAX HTTP ${res.status}`, detail: data }
    }
    return {
      ok: true,
      url: data?.message?.url,
      mid: data?.message?.body?.mid
    }
  } catch (err) {
    return { ok: false, error: netErrorMessage(err) }
  }
}

async function sendTelegram(text, { parseMode } = {}) {
  const token = process.env.TELEGRAM_BOT_TOKEN
  const chatId = process.env.TELEGRAM_CHAT_ID
  if (!token || !chatId) {
    return { ok: false, error: 'Telegram не настроен (TELEGRAM_BOT_TOKEN / TELEGRAM_CHAT_ID)' }
  }

  try {
    const url = `https://api.telegram.org/bot${token}/sendMessage`
    const payload = { chat_id: chatId, text, disable_web_page_preview: true }
    if (parseMode) payload.parse_mode = parseMode
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    })
    const raw = await res.text()
    let data
    try {
      data = JSON.parse(raw)
    } catch {
      data = { raw }
    }
    if (!res.ok || !data.ok) {
      return {
        ok: false,
        error: data?.description || `Telegram HTTP ${res.status}`,
        detail: data
      }
    }
    return {
      ok: true,
      messageId: data?.result?.message_id ?? null,
      chatId: data?.result?.chat?.id ?? chatId
    }
  } catch (err) {
    return { ok: false, error: netErrorMessage(err) }
  }
}

async function sendTelegramPhoto(imagePath, caption) {
  const token = process.env.TELEGRAM_BOT_TOKEN
  const chatId = process.env.TELEGRAM_CHAT_ID
  if (!token || !chatId) {
    return { ok: false, error: 'Telegram не настроен (TELEGRAM_BOT_TOKEN / TELEGRAM_CHAT_ID)' }
  }
  const buf = readFileSync(imagePath)
  const name = `flyer${extname(imagePath) || '.jpg'}`
  const fd = new FormData()
  fd.append('chat_id', chatId)
  if (caption) fd.append('caption', caption.slice(0, 1024))
  fd.append('photo', new Blob([buf]), name)
  const res = await fetch(`https://api.telegram.org/bot${token}/sendPhoto`, {
    method: 'POST',
    body: fd
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok || !data.ok) {
    return { ok: false, error: data?.description || `Telegram photo HTTP ${res.status}`, detail: data }
  }
  return { ok: true, messageId: data?.result?.message_id ?? null }
}

async function uploadMaxImage(imagePath) {
  const token = process.env.MAX_BOT_TOKEN
  if (!token) throw new Error('MAX_BOT_TOKEN нет')
  const init = await fetch(`${MAX_API}/uploads?type=image`, {
    method: 'POST',
    headers: { Authorization: token }
  })
  const initBody = await init.json().catch(() => ({}))
  if (!init.ok || !initBody.url) {
    throw new Error(initBody?.message || `MAX uploads HTTP ${init.status}`)
  }
  const buf = readFileSync(imagePath)
  const name = `flyer${extname(imagePath) || '.jpg'}`
  const fd = new FormData()
  fd.append('data', new Blob([buf]), name)
  const up = await fetch(assertMaxUploadUrl(initBody.url), {
    method: 'POST',
    redirect: 'error',
    headers: { Authorization: token },
    body: fd
  })
  const upBody = await up.json().catch(() => ({}))
  const attachToken = upBody.token || initBody.token || upBody?.photos?.[0]?.token
  if (!up.ok && !attachToken) {
    throw new Error(upBody?.message || `MAX upload file HTTP ${up.status}`)
  }
  if (!attachToken) throw new Error('MAX: нет token после upload')
  return attachToken
}

async function sendMaxPhoto(imagePath, text) {
  const token = process.env.MAX_BOT_TOKEN
  const chatId = process.env.MAX_CHAT_ID
  if (!token || !chatId) {
    return { ok: false, error: 'MAX не настроен (MAX_BOT_TOKEN / MAX_CHAT_ID)' }
  }
  try {
    const attachToken = await uploadMaxImage(imagePath)
    const url = `${MAX_API}/messages?chat_id=${encodeURIComponent(chatId)}`
    const payload = {
      text: text || '',
      attachments: [{ type: 'image', payload: { token: attachToken } }]
    }
    let lastErr = null
    for (let attempt = 0; attempt < 5; attempt++) {
      if (attempt) await new Promise(r => setTimeout(r, 800 * attempt))
      const res = await fetch(url, {
        method: 'POST',
        headers: { Authorization: token, 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      })
      const data = await res.json().catch(() => ({}))
      if (res.ok) {
        return { ok: true, url: data?.message?.url, mid: data?.message?.body?.mid }
      }
      lastErr = data
      const code = data?.code || data?.message || ''
      if (!String(code).includes('attachment.not.ready') && !String(code).includes('not.processed')) {
        return { ok: false, error: `MAX HTTP ${res.status}`, detail: data }
      }
    }
    return { ok: false, error: 'MAX attachment.not.ready', detail: lastErr }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) }
  }
}

const ALLOWED_CHANNELS = new Set(['telegram', 'max', 'whatsapp'])

/** Флаер: фото+caption или только текст по каналам. */
async function dispatchFlyerMessage({ text, imagePath, channels }) {
  /** @type {Record<string, { ok?: boolean, error?: string }>} */
  const results = {}
  const jobs = []
  const hasImage = Boolean(imagePath && existsSync(imagePath))

  if (channels.includes('telegram')) {
    jobs.push(
      (hasImage ? sendTelegramPhoto(imagePath, text) : sendTelegram(text))
        .then(r => { results.telegram = r })
    )
  }
  if (channels.includes('max')) {
    jobs.push(
      (hasImage ? sendMaxPhoto(imagePath, text) : sendMax(text))
        .then(r => { results.max = r })
    )
  }
  if (channels.includes('whatsapp')) {
    jobs.push(
      (hasImage
        ? sendWaImage(readFileSync(imagePath), text)
        : sendWaText(text)
      ).then(r => { results.whatsapp = r })
    )
  }
  await Promise.all(jobs)
  return results
}

function parseChannelsField(raw) {
  if (Array.isArray(raw)) return raw.filter(c => ALLOWED_CHANNELS.has(c))
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw)
      if (Array.isArray(parsed)) return parsed.filter(c => ALLOWED_CHANNELS.has(c))
    } catch { /* csv */ }
    return raw.split(/[,\s]+/).map(s => s.trim()).filter(c => ALLOWED_CHANNELS.has(c))
  }
  return []
}

function textForChannel(payload, channel) {
  if (typeof payload === 'string') return payload
  if (!payload || typeof payload !== 'object') return ''
  return payload[channel] || payload.plain || payload.default || ''
}

async function dispatchChannels(payload, channels) {
  /** @type {Record<string, { ok?: boolean, error?: string }>} */
  const results = {}
  const rich = typeof payload === 'object' && payload !== null && !Array.isArray(payload)
  const jobs = []
  const run = (name, fn) => {
    jobs.push(
      Promise.resolve()
        .then(fn)
        .then((r) => { results[name] = r || { ok: false, error: 'пустой ответ' } })
        .catch((err) => { results[name] = { ok: false, error: netErrorMessage(err) } })
    )
  }
  if (channels.includes('max')) {
    const text = textForChannel(payload, 'max')
    run('max', () => sendMax(text, rich ? { format: 'html' } : undefined))
  }
  if (channels.includes('telegram')) {
    const text = textForChannel(payload, 'telegram')
    run('telegram', () => sendTelegram(text, rich ? { parseMode: 'HTML' } : undefined))
  }
  if (channels.includes('whatsapp')) {
    const text = textForChannel(payload, 'whatsapp')
    run('whatsapp', () => sendWaText(text))
  }
  await Promise.all(jobs)
  return results
}

async function alertMorningPackFailure(pack) {
  try {
    const out = await notifyMorningPackFailure(pack)
    if (!out?.skipped) {
      console.log('[push] morning pack fail', out?.sent ?? 0, 'sent,', out?.failed ?? 0, 'failed')
    }
  } catch (err) {
    console.warn('[push] morning pack fail notify', err instanceof Error ? err.message : err)
  }
}

const server = createServer(async (req, res) => {
  try {
  const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`)

  if (req.method === 'GET' && url.pathname === '/api/health') {
    return json(res, 200, { ok: true })
  }

  if (req.method === 'GET' && url.pathname === '/api/me') {
    const ip = clientIp(req)
    const offered = extractBearer(req)
    if (offered && !resolveToken(offered) && tooMany(`login:${ip}`, LOGIN_LIMIT)) {
      return json(res, 429, { ok: false, error: 'слишком много попыток, подожди немного' })
    }
    const principal = requireAny(req, res)
    if (!principal) {
      if (offered) hit(`login:${ip}`, LOGIN_LIMIT)
      if (shouldLogDeny(ip)) {
        writeLog({
          actor: { role: 'anon', orgId: '', label: 'аноним' },
          action: 'auth.denied',
          outcome: 'fail',
          message: 'отказ во входе',
          error: 'нужен токен входа'
        }).catch(() => {})
      }
      return
    }
    clearHits(`login:${ip}`)
    if (shouldLogLogin(principal)) {
      writeLog({
        actor: actorFrom(principal),
        action: 'auth.login',
        outcome: 'ok',
        message: 'вход'
      }).catch(() => {})
    }
    return json(res, 200, {
      ok: true,
      me: publicPrincipal(principal),
      pushConfigured: isWebPushConfigured()
    })
  }

  if (req.method === 'GET' && url.pathname === '/api/push/vapid-public-key') {
    const principal = requireAny(req, res)
    if (!principal) return
    const key = getVapidPublicKey()
    if (!key) return json(res, 503, { ok: false, error: 'VAPID не настроен' })
    return json(res, 200, { ok: true, publicKey: key })
  }

  if (req.method === 'POST' && url.pathname === '/api/push/subscribe') {
    const principal = requireAny(req, res)
    if (!principal) return
    try {
      const raw = await readBody(req)
      const body = parseJsonBody(raw)
      const sub = body.subscription || body
      await upsertPushSubscription({
        endpoint: sub.endpoint,
        keys: sub.keys,
        orgId: principal.orgId,
        role: principal.role,
        label: principal.label
      })
      writeLog({
        actor: actorFrom(principal),
        action: 'push.subscribe',
        outcome: 'ok',
        message: 'включил пуш'
      }).catch(() => {})
      return json(res, 200, { ok: true })
    } catch (err) {
      writeLog({
        actor: actorFrom(principal),
        action: 'push.subscribe',
        outcome: 'fail',
        message: 'не удалось включить пуш',
        error: err instanceof Error ? err.message : 'subscribe error'
      }).catch(() => {})
      return json(res, err?.status || 400, {
        ok: false,
        error: err instanceof Error ? err.message : 'subscribe error'
      })
    }
  }

  if (req.method === 'DELETE' && url.pathname === '/api/push/subscribe') {
    const principal = requireAny(req, res)
    if (!principal) return
    try {
      const raw = await readBody(req)
      const body = parseJsonBody(raw)
      const endpoint = body.endpoint || body.subscription?.endpoint
      await removePushSubscription(endpoint, { orgId: principal.orgId, role: principal.role })
      writeLog({
        actor: actorFrom(principal),
        action: 'push.unsubscribe',
        outcome: 'ok',
        message: 'выключил пуш'
      }).catch(() => {})
      return json(res, 200, { ok: true })
    } catch (err) {
      writeLog({
        actor: actorFrom(principal),
        action: 'push.unsubscribe',
        outcome: 'fail',
        message: 'не удалось выключить пуш',
        error: err instanceof Error ? err.message : 'unsubscribe error'
      }).catch(() => {})
      return json(res, err?.status || 400, {
        ok: false,
        error: err instanceof Error ? err.message : 'unsubscribe error'
      })
    }
  }

  if (req.method === 'GET' && url.pathname === '/api/logs') {
    const principal = requireDev(req, res)
    if (!principal) {
      if (shouldLogDeny(`logs:${clientIp(req)}`)) {
        const who = resolveToken(extractBearer(req))
        writeLog({
          actor: actorFrom(who),
          action: 'logs.read',
          outcome: 'fail',
          message: 'нет доступа к журналу',
          error: who ? 'недостаточно прав' : 'нужен токен входа'
        }).catch(() => {})
      }
      return
    }
    try {
      const data = listActions({
        errors: url.searchParams.get('errors') === '1',
        q: url.searchParams.get('q') || '',
        who: url.searchParams.get('who') || '',
        limit: url.searchParams.get('limit') || 200
      })
      return json(res, 200, { ok: true, ...data })
    } catch (err) {
      return json(res, 500, {
        ok: false,
        error: err instanceof Error ? err.message : 'logs error'
      })
    }
  }

  if (req.method === 'GET' && url.pathname === '/api/stats') {
    if (!requireDigital(req, res)) return
    try {
      const stats = await getSubscriberStats({ force: url.searchParams.get('fresh') === '1' })
      return json(res, 200, { ok: true, ...stats })
    } catch (err) {
      return json(res, 500, {
        ok: false,
        error: err instanceof Error ? err.message : 'stats error'
      })
    }
  }

  // Каналы: всем залогиненным статус + ссылка; внутрянка только dev
  if (req.method === 'GET' && url.pathname === '/api/channels') {
    const principal = requireAny(req, res)
    if (!principal) return
    try {
      const wa = getWaStatus()
      const waGroup = principal.role === 'dev' ? await getWaGroupInfo() : null

      const tgToken = Boolean(process.env.TELEGRAM_BOT_TOKEN)
      const tgChat = process.env.TELEGRAM_CHAT_ID || null
      let telegramStatus = 'pending'
      if (tgToken && tgChat) telegramStatus = 'connected'
      else if (tgToken || tgChat) telegramStatus = 'offline'

      const maxToken = Boolean(process.env.MAX_BOT_TOKEN)
      const maxChat = process.env.MAX_CHAT_ID || null
      let maxStatus = 'pending'
      if (maxToken && maxChat) maxStatus = 'connected'
      else if (maxToken || maxChat) maxStatus = 'offline'

      let waStatus = 'offline'
      if (wa.open) waStatus = 'connected'
      else if (wa.status === 'qr' || wa.status === 'connecting') waStatus = 'pending'
      else if (wa.hasGroupJid) waStatus = 'pending'

      const channels = [
          {
            id: 'telegram',
            name: 'Telegram',
            short: 'TG',
            status: telegramStatus,
            title: process.env.TELEGRAM_CHAT_TITLE || 'Рассылка Анонимные Наркоманы М52',
            chatId: tgChat,
            hasToken: tgToken,
            link: process.env.TELEGRAM_CHANNEL_LINK || 'https://t.me/mailing_m52',
            botUsername: process.env.TELEGRAM_BOT_USERNAME || 'ArnolderBot',
            hint: telegramStatus === 'connected'
              ? `Бот @${process.env.TELEGRAM_BOT_USERNAME || 'ArnolderBot'} · токен в .env`
              : 'Нужны TELEGRAM_BOT_TOKEN и TELEGRAM_CHAT_ID в .env',
            detail: null,
            needs: [
              'Канал https://t.me/mailing_m52',
              'Бот @ArnolderBot — админ с правом публиковать',
              'TELEGRAM_BOT_TOKEN + TELEGRAM_CHAT_ID в .env'
            ]
          },
          {
            id: 'max',
            name: 'MAX',
            short: 'MX',
            status: maxStatus,
            title: process.env.MAX_CHANNEL_TITLE || 'Рассылка Анонимные Наркоманы М52',
            chatId: maxChat,
            hasToken: maxToken,
            link: process.env.MAX_CHANNEL_LINK || 'https://max.ru/se15171561_biz',
            botUsername: process.env.MAX_BOT_USERNAME || 'se15171561_bot',
            hint: maxStatus === 'connected'
              ? `Бот @${process.env.MAX_BOT_USERNAME || 'se15171561_bot'} · токен в .env`
              : 'Нужны MAX_BOT_TOKEN и MAX_CHAT_ID в .env',
            detail: null,
            needs: [
              `Канал ${process.env.MAX_CHANNEL_LINK || 'https://max.ru/se15171561_biz'}`,
              `Бот @${process.env.MAX_BOT_USERNAME || 'se15171561_bot'}`,
              'MAX_BOT_TOKEN + MAX_CHAT_ID в .env'
            ]
          },
          {
            id: 'whatsapp',
            name: 'WhatsApp',
            short: 'WA',
            status: waStatus,
            title: waGroup?.subject || process.env.WA_GROUP_TITLE || 'Группа рассылки',
            chatId: wa.groupJid,
            hasToken: false,
            link: process.env.WA_INVITE_LINK || null,
            botUsername: null,
            hint: wa.open
              ? `Baileys · сессия open${waGroup?.size != null ? ` · ${waGroup.size} уч.` : ''}`
              : wa.status === 'qr'
                ? 'Ждёт скана QR (/api/wa/qr)'
                : 'Baileys · WA_GROUP_JID + сессия .wa-auth',
            detail: wa.lastError || (wa.status !== 'open' ? `baileys:${wa.status}` : null),
            needs: [
              'Одна группа WhatsApp на местность',
              'Сессия Baileys (.wa-auth) на сервере',
              'WA_GROUP_JID=…@g.us в .env',
              'Раз в ~14 дней открыть WA на телефоне'
            ],
            wa: {
              session: wa.status,
              open: wa.open,
              qr: Boolean(wa.lastQr),
              size: waGroup?.size ?? null
            }
          }
        ]
      return json(res, 200, {
        ok: true,
        channels: channels.map(ch => publicChannel(ch, principal.role))
      })
    } catch (err) {
      return json(res, 500, {
        ok: false,
        error: err instanceof Error ? err.message : 'channels error'
      })
    }
  }

  if (req.method === 'GET' && url.pathname === '/api/wa/status') {
    if (!requireDev(req, res)) return
    const { authDir: _authDir, ...safe } = getWaStatus()
    return json(res, 200, { ok: true, ...safe })
  }

  // QR локально (png data-URL), без сторонних сервисов.
  if (req.method === 'GET' && url.pathname === '/api/wa/qr') {
    if (!requireDev(req, res)) return
    const qr = getWaQr()
    const st = getWaStatus()
    if (st.open) {
      const html = `<!doctype html><meta charset="utf-8"><title>WA</title>
        <body style="font:16px system-ui;padding:2rem"><p>WhatsApp уже подключён.</p></body>`
      res.writeHead(200, applySecurityHeaders({ 'Content-Type': 'text/html; charset=utf-8' }))
      return res.end(html)
    }
    if (!qr) {
      const html = `<!doctype html><meta charset="utf-8"><meta http-equiv="refresh" content="2">
        <title>WA QR</title><body style="font:16px system-ui;padding:2rem">
        <p>Ждём QR… статус: <b>${st.status}</b>. Страница обновится сама.</p></body>`
      res.writeHead(200, applySecurityHeaders({ 'Content-Type': 'text/html; charset=utf-8' }))
      return res.end(html)
    }
    const img = await QRCode.toDataURL(qr, {
      width: 320,
      margin: 2,
      errorCorrectionLevel: 'M'
    })
    const html = `<!doctype html><meta charset="utf-8"><meta http-equiv="refresh" content="15">
      <title>WhatsApp QR</title>
      <body style="font:16px system-ui;display:grid;place-items:center;min-height:100vh;margin:0;background:#111;color:#eee">
        <div style="text-align:center">
          <h1 style="font-size:1.1rem;font-weight:600">Сканируй WhatsApp → Связанные устройства</h1>
          <img src="${img}" alt="QR" width="320" height="320" style="background:#fff;padding:12px;border-radius:12px"/>
          <p style="opacity:.7;margin-top:1rem">Обновляется раз в 15с · ${st.status}</p>
        </div>
      </body>`
    res.writeHead(200, applySecurityHeaders({ 'Content-Type': 'text/html; charset=utf-8' }))
    return res.end(html)
  }

  // Список предложений срочных
  if (req.method === 'GET' && url.pathname === '/api/urgent') {
    const principal = requireMailParticipant(req, res)
    if (!principal) return
    return json(res, 200, {
      ok: true,
      items: listUrgentProposals({
        orgId: principal.orgId,
        role: principal.role
      })
    })
  }

  if (req.method === 'POST' && url.pathname === '/api/urgent') {
    const principal = requireMailParticipant(req, res)
    if (!principal) return
    try {
      const raw = await readBody(req)
      const body = parseJsonBody(raw)
      const text = typeof body.text === 'string' ? body.text.trim() : ''
      const channels = Array.isArray(body.channels)
        ? body.channels.filter(c => ALLOWED_CHANNELS.has(c))
        : []

      if (text.length < 5) {
        return json(res, 400, { ok: false, error: 'Текст слишком короткий' })
      }
      if (!channels.length) {
        return json(res, 400, { ok: false, error: 'Не выбран канал' })
      }
      if (hit(`urgent:${principal.orgId}`, URGENT_LIMIT)) {
        return json(res, 429, { ok: false, error: 'слишком много срочных, подожди немного' })
      }

      const outgoing = withOrgPrefix(text, principal.label)
      const item = await createUrgentProposal({
        text,
        channels,
        orgId: principal.orgId,
        orgLabel: principal.label,
        createdByRole: principal.role,
        status: 'sending'
      })
      let results
      try {
        results = await dispatchChannels(outgoing, channels)
      } catch (err) {
        await updateUrgentProposal(item.id, {
          status: 'failed',
          sendResults: publicSendResults(Object.fromEntries(
            channels.map(c => [c, { ok: false, error: err instanceof Error ? err.message : 'ошибка отправки' }])
          ))
        })
        throw err
      }
      const anyOk = Object.values(results).some(r => r && r.ok)
      const allOk = channels.every(c => results[c]?.ok)
      await updateUrgentProposal(item.id, { sendResults: publicSendResults(results), status: anyOk ? 'sent' : 'failed' })
      const outcome = sendOutcome(allOk, anyOk)
      await writeLog({
        actor: actorFrom(principal),
        action: 'urgent.send',
        outcome,
        message: `срочное: ${shortText(text)} · ${summarizeSendResults(results)}`,
        error: allOk ? null : (summarizeSendResults(results) || 'ошибка отправки')
      })
      if (!allOk) {
        await alertDevError({
          title: 'Срочное: не всё ушло',
          body: summarizeSendResults(results) || 'ошибка отправки',
          tag: `urgent-fail-${item.id}`,
          url: '/urgent'
        })
      }

      return json(res, anyOk ? 200 : 502, {
        itemId: item.id,
        ok: anyOk,
        allOk,
        results: publicSendResults(results)
      })
    } catch (err) {
      await writeLog({
        actor: actorFrom(principal),
        action: 'urgent.send',
        outcome: 'fail',
        message: 'срочное не отправилось',
        error: err instanceof Error ? err.message : 'server error'
      })
      await alertDevError({
        title: 'Срочное: ошибка отправки',
        body: err instanceof Error ? err.message : 'server error',
        tag: 'urgent-fail',
        url: '/urgent'
      })
      return json(res, err?.status || 500, {
        ok: false,
        error: err instanceof Error ? err.message : 'server error'
      })
    }
  }

  const urgentModMatch = url.pathname.match(/^\/api\/urgent\/([^/]+)\/(approve|reject)$/)
  if (req.method === 'POST' && urgentModMatch) {
    const principal = requireMail(req, res)
    if (!principal) return
    const id = urgentModMatch[1]
    const action = urgentModMatch[2]
    try {
      const raw = await readBody(req)
      const body = parseJsonBody(raw)
      let item = await moderateUrgent(id, {
        action,
        note: body.note || '',
        text: body.text,
        channels: Array.isArray(body.channels)
          ? body.channels.filter(c => ALLOWED_CHANNELS.has(c))
          : undefined,
        by: principal.label
      })
      if (!item) return json(res, 404, { ok: false, error: 'не найден' })

      if (action === 'approve') {
        const results = await dispatchChannels(withOrgPrefix(item.text, item.orgLabel), item.channels)
        const anyOk = Object.values(results).some(r => r && r.ok)
        const allOk = (item.channels || []).every(c => results[c]?.ok)
        item = await updateUrgentProposal(id, {
          sendResults: publicSendResults(results),
          status: anyOk ? 'sent' : 'failed'
        })
        notifyUrgentStatus(item, anyOk ? 'отправлено' : 'ошибка отправки').catch(() => {})
        const outcome = sendOutcome(allOk, anyOk)
        await writeLog({
          actor: actorFrom(principal),
          action: 'urgent.approve',
          outcome,
          message: `одобрил срочное · ${summarizeSendResults(results)}`,
          error: allOk ? null : (summarizeSendResults(results) || 'ошибка отправки')
        })
        if (anyOk && !allOk) {
          await alertDevError({
            title: 'Срочное: не всё ушло',
            body: summarizeSendResults(results) || 'ошибка отправки',
            tag: `urgent-fail-${id}`,
            url: '/urgent'
          })
        }
        return json(res, anyOk ? 200 : 502, { ok: anyOk, allOk, item, results: publicSendResults(results) })
      }

      notifyUrgentStatus(item, 'отклонено').catch(() => {})
      await writeLog({
        actor: actorFrom(principal),
        action: 'urgent.reject',
        outcome: 'ok',
        message: 'отклонил срочное'
      })
      return json(res, 200, { ok: true, item })
    } catch (err) {
      await writeLog({
        actor: actorFrom(principal),
        action: 'urgent.moderate',
        outcome: 'fail',
        message: 'модерация срочного не прошла',
        error: err instanceof Error ? err.message : 'urgent moderate error'
      })
      if ((err?.status || 500) >= 500) {
        await alertDevError({
          title: 'Срочное: модерация упала',
          body: err instanceof Error ? err.message : 'urgent moderate error',
          tag: `urgent-moderate-${id}`,
          url: '/urgent'
        })
      }
      return json(res, err?.status || 500, {
        ok: false,
        error: err instanceof Error ? err.message : 'urgent moderate error'
      })
    }
  }

  // Превью: медитация + расписание на сегодня (без отправки)
  if (req.method === 'GET' && url.pathname === '/api/schedule/preview') {
    if (!requireMail(req, res)) return
    try {
      const weekdayParam = url.searchParams.get('weekday')
      const weekday = weekdayParam ? Number(weekdayParam) : moscowNow().weekday
      if (!Number.isInteger(weekday) || weekday < 1 || weekday > 7) {
        return json(res, 400, { ok: false, error: 'weekday 1..7' })
      }
      const [meditationSettled, digestSettled] = await Promise.allSettled([
        buildMeditation(),
        buildDigest({ weekday })
      ])
      const meditation = meditationSettled.status === 'fulfilled' ? meditationSettled.value : null
      const digest = digestSettled.status === 'fulfilled' ? digestSettled.value : null
      const errors = []
      if (meditationSettled.status === 'rejected') {
        errors.push(meditationSettled.reason instanceof Error ? meditationSettled.reason.message : String(meditationSettled.reason))
      } else if (meditation?.warning) errors.push(`медитация: ${meditation.warning}`)
      if (digestSettled.status === 'rejected') {
        errors.push(digestSettled.reason instanceof Error ? digestSettled.reason.message : String(digestSettled.reason))
      } else if (digest?.warning) errors.push(`расписание: ${digest.warning}`)

      if (!meditation && !digest) {
        return json(res, 502, {
          ok: false,
          error: errors.join('; ') || 'preview failed',
          status: publicScheduleStatus()
        })
      }

      return json(res, 200, {
        ok: true,
        meditation,
        digest,
        // совместимость со старым UI
        text: digest?.text || '',
        dayName: digest?.dayName || '',
        count: digest?.count || 0,
        source: digest?.source || '',
        warning: errors.join('; ') || undefined,
        status: publicScheduleStatus()
      })
    } catch (err) {
      return json(res, 502, {
        ok: false,
        error: err instanceof Error ? err.message : 'schedule preview error',
        status: publicScheduleStatus()
      })
    }
  }

  if (req.method === 'GET' && url.pathname === '/api/schedule/status') {
    if (!requireMail(req, res)) return
    return json(res, 200, { ok: true, status: publicScheduleStatus(), moscow: moscowNow() })
  }

  // Принудительная отправка morning pack (медитация + расписание)
  if (req.method === 'POST' && url.pathname === '/api/schedule/send') {
    const principal = requireMail(req, res)
    if (!principal) return
    if (hit(`schedule:${principal.orgId}`, SEND_LIMIT)) {
      return json(res, 429, { ok: false, error: 'слишком много отправок, подожди немного' })
    }
    let trigger = 'manual'
    let dryRun = process.env.SCHEDULE_DRY_RUN === '1'
    try {
      const raw = await readBody(req)
      const body = parseJsonBody(raw)
      const channels = Array.isArray(body.channels)
        ? body.channels.filter(c => ALLOWED_CHANNELS.has(c))
        : ['telegram', 'max', 'whatsapp']
      if (!channels.length) {
        return json(res, 400, { ok: false, error: 'Не выбран канал' })
      }
      dryRun = body.dryRun === true || process.env.SCHEDULE_DRY_RUN === '1'
      trigger = body.trigger === 'cron' ? 'cron' : 'manual'
      const out = await withMorningPackLock(() => sendMorningPack({
        sendFn: dispatchChannels,
        channels,
        trigger,
        dryRun
      }))
      if (!out.dryRun && out.ok) markCronDayDone(moscowNow().ymd)
      await alertMorningPackFailure(out)
      const outcome = sendOutcome(Boolean(out.allOk), Boolean(out.ok))
      await writeLog({
        actor: actorFrom(principal),
        action: 'schedule.send',
        outcome: out.dryRun && outcome === 'ok' ? 'ok' : outcome,
        message: `${out.dryRun ? 'dry-run · ' : ''}${trigger === 'manual' ? 'ручная' : trigger} отправка утра · ${summarizeSendResults(out.results) || out.error || ''}`,
        error: out.allOk ? null : (summarizeSendResults(out.results) || out.error || 'ошибка отправки')
      })
      return json(res, out.ok ? 200 : 502, {
        ...out,
        results: publicSendResults(out.results),
        status: publicScheduleStatus()
      })
    } catch (err) {
      const error = err instanceof Error ? err.message : 'schedule send error'
      recordScheduleLaunchFailure({ error, trigger })
      await alertMorningPackFailure({ allOk: false, error, dryRun })
      await writeLog({
        actor: actorFrom(principal),
        action: 'schedule.send',
        outcome: 'fail',
        message: 'ошибка запуска утра',
        error
      })
      return json(res, 500, {
        ok: false,
        error,
        status: publicScheduleStatus()
      })
    }
  }

  // ——— Флаеры ———
  if (req.method === 'GET' && url.pathname === '/api/flyers') {
    const principal = requireMailParticipant(req, res)
    if (!principal) return
    return json(res, 200, {
      ok: true,
      flyers: listFlyers({ orgId: principal.orgId, role: principal.role }),
      dryRunEnv: flyerDryRunEnabled(),
      me: publicPrincipal(principal)
    })
  }

  const flyerImageMatch = url.pathname.match(/^\/api\/flyers\/([^/]+)\/image$/)
  if (req.method === 'GET' && flyerImageMatch) {
    const principal = requireMailParticipant(req, res)
    if (!principal) return
    const flyer = getFlyerRaw(flyerImageMatch[1])
    if (!flyer) return json(res, 404, { ok: false, error: 'нет картинки' })
    if (principal.role === 'member' && flyer.orgId !== principal.orgId) {
      return json(res, 403, { ok: false, error: 'чужой флаер' })
    }
    const path = resolveFlyerImagePath(flyer)
    if (!path || !existsSync(path)) {
      return json(res, 404, { ok: false, error: 'нет картинки' })
    }
    const buf = readFileSync(path)
    res.writeHead(200, applySecurityHeaders({
      'Content-Type': imageContentType(path, buf),
      'Content-Length': buf.length,
      'Cache-Control': 'private, no-store'
    }))
    return res.end(buf)
  }

  if (req.method === 'POST' && url.pathname === '/api/flyers') {
    const principal = requireMailParticipant(req, res)
    if (!principal) return
    try {
      const { fields, file } = await parseMultipart(req)
      const flyer = await createFlyer({
        title: fields.title || '',
        eventDate: fields.eventDate || '',
        caption: fields.caption || '',
        place: fields.place || '',
        type: fields.type || 'other',
        channels: principal.role === 'member'
          ? ['telegram', 'max', 'whatsapp']
          : parseChannelsField(fields.channels),
        file,
        orgId: principal.orgId,
        orgLabel: principal.label,
        createdByRole: principal.role
      })
      if (flyer.status === 'pending') {
        notifyNewFlyerProposal(flyer).catch(() => {})
      }
      await writeLog({
        actor: actorFrom(principal),
        action: 'flyer.create',
        outcome: 'ok',
        message: `создал флаер: ${shortText(flyer.title || '')}`
      })
      return json(res, 201, { ok: true, flyer })
    } catch (err) {
      const status = err?.status || 400
      await writeLog({
        actor: actorFrom(principal),
        action: 'flyer.create',
        outcome: 'fail',
        message: 'не удалось создать флаер',
        error: err instanceof Error ? err.message : 'flyer create error'
      })
      return json(res, status, {
        ok: false,
        error: err instanceof Error ? err.message : 'flyer create error'
      })
    }
  }

  const flyerModMatch = url.pathname.match(/^\/api\/flyers\/([^/]+)\/(approve|reject)$/)
  if (req.method === 'POST' && flyerModMatch) {
    const principal = requireMail(req, res)
    if (!principal) return
    try {
      const raw = await readBody(req)
      const body = parseJsonBody(raw)
      const flyer = await moderateFlyer(flyerModMatch[1], {
        action: flyerModMatch[2],
        note: body.note || '',
        by: principal.label
      })
      if (!flyer) return json(res, 404, { ok: false, error: 'не найден' })
      notifyFlyerStatus(
        flyer,
        flyerModMatch[2] === 'approve' ? 'одобрен' : 'отклонён'
      ).catch(() => {})
      await writeLog({
        actor: actorFrom(principal),
        action: flyerModMatch[2] === 'approve' ? 'flyer.approve' : 'flyer.reject',
        outcome: 'ok',
        message: `${flyerModMatch[2] === 'approve' ? 'одобрил' : 'отклонил'} флаер: ${shortText(flyer.title || '')}`
      })
      return json(res, 200, { ok: true, flyer })
    } catch (err) {
      await writeLog({
        actor: actorFrom(principal),
        action: 'flyer.moderate',
        outcome: 'fail',
        message: 'модерация флаера не прошла',
        error: err instanceof Error ? err.message : 'flyer moderate error'
      })
      return json(res, err?.status || 500, {
        ok: false,
        error: err instanceof Error ? err.message : 'flyer moderate error'
      })
    }
  }

  const flyerSendMatch = url.pathname.match(/^\/api\/flyers\/([^/]+)\/send$/)
  if (req.method === 'POST' && flyerSendMatch) {
    const principal = requireMail(req, res)
    if (!principal) return
    if (hit(`flyer-send:${principal.orgId}`, SEND_LIMIT)) {
      return json(res, 429, { ok: false, error: 'слишком много отправок, подожди немного' })
    }
    try {
      const out = await sendFlyerById(
        flyerSendMatch[1],
        'manual',
        dispatchFlyerMessage,
        { dryRun: flyerDryRunEnabled() }
      )
      if (out.flyer) {
        notifyFlyerStatus(out.flyer, out.ok ? 'отправлен' : 'ошибка отправки').catch(() => {})
      }
      const outcome = sendOutcome(Boolean(out.allOk), Boolean(out.ok))
      await writeLog({
        actor: actorFrom(principal),
        action: 'flyer.send',
        outcome,
        message: `${out.dryRun ? 'dry-run · ' : ''}отправил флаер: ${shortText(out.flyer?.title || flyerSendMatch[1])} · ${summarizeSendResults(out.results)}`,
        error: out.allOk ? null : (summarizeSendResults(out.results) || 'ошибка отправки')
      })
      if (!out.dryRun && out.ok && !out.allOk) {
        await alertDevError({
          title: 'Флаер: не всё ушло',
          body: `${shortText(out.flyer?.title || '')} · ${summarizeSendResults(out.results) || 'ошибка отправки'}`,
          tag: `flyer-fail-${flyerSendMatch[1]}`,
          url: '/flyers'
        })
      }
      return json(res, out.ok ? 200 : 502, { ...out, results: publicSendResults(out.results) })
    } catch (err) {
      await writeLog({
        actor: actorFrom(principal),
        action: 'flyer.send',
        outcome: 'fail',
        message: 'ошибка отправки флаера',
        error: err instanceof Error ? err.message : 'flyer send error'
      })
      await alertDevError({
        title: 'Флаер: ошибка отправки',
        body: err instanceof Error ? err.message : 'flyer send error',
        tag: `flyer-fail-${flyerSendMatch[1]}`,
        url: '/flyers'
      })
      return json(res, err?.status || 500, {
        ok: false,
        error: err instanceof Error ? err.message : 'flyer send error'
      })
    }
  }

  const flyerIdMatch = url.pathname.match(/^\/api\/flyers\/([^/]+)$/)
  if (flyerIdMatch) {
    const id = flyerIdMatch[1]
    if (req.method === 'GET') {
      const principal = requireMailParticipant(req, res)
      if (!principal) return
      const flyer = getFlyer(id)
      if (!flyer) return json(res, 404, { ok: false, error: 'не найден' })
      if (principal.role === 'member' && flyer.orgId !== principal.orgId) {
        return json(res, 403, { ok: false, error: 'чужой флаер' })
      }
      return json(res, 200, { ok: true, flyer })
    }
    if (req.method === 'PUT' || req.method === 'PATCH') {
      const principal = requireMailParticipant(req, res)
      if (!principal) return
      const existing = getFlyerRaw(id)
      if (!existing) return json(res, 404, { ok: false, error: 'не найден' })
      if (principal.role === 'member') {
        if (existing.orgId !== principal.orgId) {
          return json(res, 403, { ok: false, error: 'чужой флаер' })
        }
        if (existing.status !== 'pending' && existing.status !== 'rejected') {
          return json(res, 403, { ok: false, error: 'можно править только pending/отклонённые' })
        }
      }
      try {
        const { fields, file } = await parseMultipart(req)
        const flyer = await updateFlyer(id, {
          title: fields.title,
          eventDate: fields.eventDate,
          caption: fields.caption,
          place: fields.place,
          type: fields.type,
          channels: principal.role === 'member'
            ? ['telegram', 'max', 'whatsapp']
            : (fields.channels !== undefined ? parseChannelsField(fields.channels) : undefined),
          file,
          resubmitStatus: existing.status === 'rejected'
            ? (canMail(principal.role) ? 'scheduled' : 'pending')
            : null
        })
        if (!flyer) return json(res, 404, { ok: false, error: 'не найден' })
        if (flyer.status === 'pending' && existing.status === 'rejected') {
          notifyNewFlyerProposal(flyer).catch(() => {})
        }
        await writeLog({
          actor: actorFrom(principal),
          action: 'flyer.update',
          outcome: 'ok',
          message: `правил флаер: ${shortText(flyer.title || id)}`
        })
        return json(res, 200, { ok: true, flyer })
      } catch (err) {
        const status = err?.status || 400
        await writeLog({
          actor: actorFrom(principal),
          action: 'flyer.update',
          outcome: 'fail',
          message: 'не удалось править флаер',
          error: err instanceof Error ? err.message : 'flyer update error'
        })
        return json(res, status, {
          ok: false,
          error: err instanceof Error ? err.message : 'flyer update error'
        })
      }
    }
    if (req.method === 'DELETE') {
      const principal = requireMailParticipant(req, res)
      if (!principal) return
      const existing = getFlyerRaw(id)
      if (!existing) return json(res, 404, { ok: false, error: 'не найден' })
      if (principal.role === 'member') {
        const canCancel = existing.orgId === principal.orgId
          && (existing.status === 'pending' || existing.status === 'rejected')
        if (!canCancel) {
          return json(res, 403, { ok: false, error: 'нельзя отменить' })
        }
      }
      if (url.searchParams.get('hard') === '1') {
        if (principal.role !== 'digital' && principal.role !== 'dev') {
          return json(res, 403, { ok: false, error: 'hard delete только Digital и разработчик' })
        }
        const ok = await deleteFlyer(id)
        await writeLog({
          actor: actorFrom(principal),
          action: 'flyer.delete',
          outcome: ok ? 'ok' : 'fail',
          message: ok ? `удалил флаер: ${shortText(existing.title || id)}` : 'флаер не найден',
          error: ok ? null : 'не найден'
        })
        return json(res, ok ? 200 : 404, { ok })
      }
      try {
        const flyer = await cancelFlyer(id)
        if (!flyer) return json(res, 404, { ok: false, error: 'не найден' })
        await writeLog({
          actor: actorFrom(principal),
          action: 'flyer.cancel',
          outcome: 'ok',
          message: `отменил флаер: ${shortText(flyer.title || id)}`
        })
        return json(res, 200, { ok: true, flyer })
      } catch (err) {
        await writeLog({
          actor: actorFrom(principal),
          action: 'flyer.cancel',
          outcome: 'fail',
          message: 'не удалось отменить флаер',
          error: err instanceof Error ? err.message : 'flyer cancel error'
        })
        return json(res, err?.status || 400, {
          ok: false,
          error: err instanceof Error ? err.message : 'flyer cancel error'
        })
      }
    }
  }

  // ——— Чаты админу сайта ———
  if (req.method === 'GET' && url.pathname === '/api/site-chats') {
    const principal = requireSiteChat(req, res)
    if (!principal) return
    return json(res, 200, {
      ok: true,
      threads: listSiteThreads(principal),
      me: publicPrincipal(principal)
    })
  }

  if (req.method === 'POST' && url.pathname === '/api/site-chats') {
    const principal = requireSiteChat(req, res)
    if (!principal) return
    if (principal.role !== 'member') {
      return json(res, 403, { ok: false, error: 'чат создаёт только участник' })
    }
    const thread = await ensureThread({ orgId: principal.orgId, orgLabel: principal.label })
    await writeLog({
      actor: actorFrom(principal),
      action: 'site.thread',
      outcome: 'ok',
      message: 'открыл чат с админом сайта'
    })
    return json(res, 200, { ok: true, thread })
  }

  const siteDoneMatch = url.pathname.match(/^\/api\/site-chats\/messages\/([^/]+)\/done$/)
  if (req.method === 'POST' && siteDoneMatch) {
    const principal = requireSiteAdmin(req, res)
    if (!principal) return
    try {
      const raw = await readBody(req)
      const body = parseJsonBody(raw)
      const message = await setMessageDone(siteDoneMatch[1], {
        done: body.done !== false,
        by: principal.label
      })
      if (!message) return json(res, 404, { ok: false, error: 'сообщение не найдено' })
      const thread = getThread(message.threadId)
      if (thread) notifySiteChatDone(thread, message).catch(() => {})
      await writeLog({
        actor: actorFrom(principal),
        action: 'site.done',
        outcome: 'ok',
        message: message.done ? 'отметил сообщение выполненным' : 'снял отметку выполнения'
      })
      return json(res, 200, { ok: true, message })
    } catch (err) {
      await writeLog({
        actor: actorFrom(principal),
        action: 'site.done',
        outcome: 'fail',
        message: 'не удалось отметить сообщение',
        error: err instanceof Error ? err.message : 'done error'
      })
      return json(res, err?.status || 400, {
        ok: false,
        error: err instanceof Error ? err.message : 'done error'
      })
    }
  }

  const siteRejectMatch = url.pathname.match(/^\/api\/site-chats\/messages\/([^/]+)\/reject$/)
  if (req.method === 'POST' && siteRejectMatch) {
    const principal = requireSiteAdmin(req, res)
    if (!principal) return
    try {
      const raw = await readBody(req)
      const body = parseJsonBody(raw)
      const message = await setMessageRejected(siteRejectMatch[1], {
        rejected: body.rejected !== false,
        note: body.note || '',
        by: principal.label
      })
      if (!message) return json(res, 404, { ok: false, error: 'сообщение не найдено' })
      const thread = getThread(message.threadId)
      if (thread) notifySiteChatRejected(thread, message).catch(() => {})
      await writeLog({
        actor: actorFrom(principal),
        action: 'site.reject',
        outcome: 'ok',
        message: message.rejected ? 'отклонил сообщение' : 'снял отклонение'
      })
      return json(res, 200, { ok: true, message })
    } catch (err) {
      await writeLog({
        actor: actorFrom(principal),
        action: 'site.reject',
        outcome: 'fail',
        message: 'не удалось отклонить сообщение',
        error: err instanceof Error ? err.message : 'reject error'
      })
      return json(res, err?.status || 400, {
        ok: false,
        error: err instanceof Error ? err.message : 'reject error'
      })
    }
  }

  const siteDeleteMatch = url.pathname.match(/^\/api\/site-chats\/messages\/([^/]+)\/delete$/)
  if (req.method === 'POST' && siteDeleteMatch) {
    const principal = requireSiteChat(req, res)
    if (!principal) return
    try {
      const raw = await readBody(req)
      const body = parseJsonBody(raw)
      const result = await deleteSiteMessage(siteDeleteMatch[1], principal, body?.scope)
      await writeLog({
        actor: actorFrom(principal),
        action: 'site.delete',
        outcome: 'ok',
        message: body?.scope === 'all' ? 'удалил сообщение у всех' : 'удалил сообщение у себя'
      })
      return json(res, 200, { ok: true, ...result })
    } catch (err) {
      await writeLog({
        actor: actorFrom(principal),
        action: 'site.delete',
        outcome: 'fail',
        message: 'не удалось удалить сообщение',
        error: err instanceof Error ? err.message : 'delete error'
      })
      return json(res, err?.status || 400, {
        ok: false,
        error: err instanceof Error ? err.message : 'delete error'
      })
    }
  }

  const siteFileMatch = url.pathname.match(/^\/api\/site-chats\/([^/]+)\/files\/([^/]+)$/)
  if (req.method === 'GET' && siteFileMatch) {
    const principal = requireSiteChat(req, res)
    if (!principal) return
    const thread = getThread(siteFileMatch[1])
    if (!thread || !canAccessThread(principal, thread)) {
      return json(res, 403, { ok: false, error: 'нет доступа' })
    }
    if (!canAccessChatFile(principal, siteFileMatch[1], siteFileMatch[2])) {
      return json(res, 404, { ok: false, error: 'файл не найден' })
    }
    const path = resolveChatFilePath(siteFileMatch[1], siteFileMatch[2])
    if (!path) return json(res, 404, { ok: false, error: 'файл не найден' })
    const buf = readFileSync(path)
    res.writeHead(200, applySecurityHeaders({
      'Content-Type': imageContentType(path, buf),
      'Content-Length': buf.length,
      'Cache-Control': 'private, no-store'
    }))
    return res.end(buf)
  }

  const siteMsgsMatch = url.pathname.match(/^\/api\/site-chats\/([^/]+)\/messages$/)
  if (siteMsgsMatch) {
    const threadId = siteMsgsMatch[1]
    if (req.method === 'GET') {
      const principal = requireSiteChat(req, res)
      if (!principal) return
      const thread = getThread(threadId)
      if (!thread || !canAccessThread(principal, thread)) {
        return json(res, 403, { ok: false, error: 'нет доступа' })
      }
      if (principal.role !== 'dev') await markSiteThreadRead(threadId, principal)
      return json(res, 200, {
        ok: true,
        thread,
        messages: listSiteMessages(threadId, principal)
      })
    }
    if (req.method === 'POST') {
      const principal = requireSiteChat(req, res)
      if (!principal) return
      try {
        const thread = getThread(threadId)
        if (!thread || !canAccessThread(principal, thread)) {
          return json(res, 403, { ok: false, error: 'нет доступа' })
        }
        if (principal.role === 'member' && thread.orgId !== principal.orgId) {
          return json(res, 403, { ok: false, error: 'чужой чат' })
        }

        const ct = req.headers['content-type'] || ''
        let text = ''
        /** @type {Array<{ buffer: Buffer, filename: string, mime: string }>} */
        let files = []
        if (ct.includes('multipart/form-data')) {
          const parsed = await parseMultipartFiles(req)
          text = parsed.fields.text || ''
          files = parsed.files
        } else {
          const raw = await readBody(req)
          const body = parseJsonBody(raw)
          text = body.text || ''
        }

        const from = siteChatFrom(principal.role)

        const message = await addSiteMessage({
          threadId: thread.id,
          from,
          authorLabel: principal.label,
          text,
          files
        })

        if (from === 'member') {
          notifySiteChatNewMessage(thread, message).catch(() => {})
        } else {
          notifySiteChatReply(thread, message).catch(() => {})
        }

        await writeLog({
          actor: actorFrom(principal),
          action: 'site.message',
          outcome: 'ok',
          message: files.length
            ? `написал в чат сайта · ${files.length} фото`
            : `написал в чат сайта · ${shortText(text, 60) || 'без текста'}`
        })
        return json(res, 201, { ok: true, message, thread: getThread(thread.id) })
      } catch (err) {
        await writeLog({
          actor: actorFrom(principal),
          action: 'site.message',
          outcome: 'fail',
          message: 'не удалось отправить сообщение в чат',
          error: err instanceof Error ? err.message : 'message error'
        })
        return json(res, err?.status || 400, {
          ok: false,
          error: err instanceof Error ? err.message : 'message error'
        })
      }
    }
  }

  json(res, 404, { ok: false, error: 'not found' })
  } catch (err) {
    if (res.headersSent) return
    const status = err?.status || 500
    writeLog({
      actor: SYSTEM_ACTOR,
      action: 'api.error',
      outcome: 'fail',
      message: 'необработанная ошибка API',
      error: err instanceof Error ? err.message : 'server error'
    }).catch(() => {})
    if (status >= 500) {
      alertDevError({
        title: 'API: ошибка сервера',
        body: err instanceof Error ? err.message : 'server error',
        tag: 'api-500',
        url: '/logs'
      }).catch(() => {})
    }
    json(res, status, {
      ok: false,
      error: redactLogText(err instanceof Error ? err.message : 'server error')
    })
  }
})

server.listen(PORT, HOST, () => {
  console.log(`mailing52-api http://${HOST}:${PORT}`)
  purgeExpiredFlyerImages()
    .then((purge) => {
      if (purge.purged || purge.orphans) {
        console.log('[flyers] startup purge images', purge.purged, 'orphans=', purge.orphans)
      }
    })
    .catch((err) => {
      console.warn('[flyers] startup purge failed', err instanceof Error ? err.message : err)
    })
  startStatsCron()

  startScheduleCron(async (trigger) => {
    console.log(`[schedule] ${trigger} start`)
    let out = { ok: false, anyOk: false, dryRun: process.env.SCHEDULE_DRY_RUN === '1' }
    try {
      out = await withMorningPackLock(() => sendMorningPack({
        sendFn: dispatchChannels,
        channels: ['telegram', 'max', 'whatsapp'],
        trigger
      }))
      await alertMorningPackFailure(out)
      const outcome = sendOutcome(Boolean(out.allOk), Boolean(out.ok))
      await writeLog({
        actor: SYSTEM_ACTOR,
        action: 'schedule.cron',
        outcome: out.dryRun && outcome === 'ok' ? 'ok' : outcome,
        message: `${out.dryRun ? 'dry-run · ' : ''}утро ${trigger} · ${summarizeSendResults(out.results) || out.error || ''}`,
        error: out.allOk ? null : (summarizeSendResults(out.results) || out.error || 'ошибка отправки')
      })
      console.log(
        `[schedule] ${trigger} done`,
        out.allOk ? 'allOk' : out.ok ? 'partial' : 'fail',
        'med=', out.meditation?.title || '—',
        'meetings=', out.digest?.count
      )
    } catch (err) {
      const error = err instanceof Error ? err.message : String(err)
      await alertMorningPackFailure({ allOk: false, error })
      recordScheduleLaunchFailure({ error, trigger })
      await writeLog({
        actor: SYSTEM_ACTOR,
        action: 'schedule.cron',
        outcome: 'fail',
        message: 'ошибка запуска утра',
        error
      })
      console.warn('[schedule] pack failed', error)
    }
    try {
      const fly = await processFlyerWindows(dispatchFlyerMessage)
      console.log(`[flyers] ${trigger} windows`, fly.count, fly.dryRun ? 'dry-run' : '')
      for (const item of fly.results || []) {
        const outcome = item.error
          ? 'fail'
          : sendOutcome(Boolean(item.allOk), Boolean(item.ok))
        await writeLog({
          actor: SYSTEM_ACTOR,
          action: 'flyer.window',
          outcome: fly.dryRun && outcome === 'ok' ? 'ok' : outcome,
          message: `${fly.dryRun ? 'dry-run · ' : ''}окно ${item.window}: ${shortText(item.title || item.id)} · ${summarizeSendResults(item.results) || item.error || ''}`,
          error: outcome === 'ok' ? null : (summarizeSendResults(item.results) || item.error || 'ошибка отправки')
        })
        if (!fly.dryRun && outcome !== 'ok') {
          await alertDevError({
            title: 'Флаер: окно не всё ушло',
            body: `${shortText(item.title || item.id)} · ${summarizeSendResults(item.results) || item.error || 'ошибка'}`,
            tag: `flyer-window-${item.id}-${item.window}`,
            url: '/flyers'
          })
        }
      }
    } catch (err) {
      const error = err instanceof Error ? err.message : String(err)
      await writeLog({
        actor: SYSTEM_ACTOR,
        action: 'flyer.window',
        outcome: 'fail',
        message: 'автоокна флаеров упали',
        error
      })
      await alertDevError({
        title: 'Флаеры: окна не отработали',
        body: error,
        tag: `flyer-windows-${moscowNow().ymd}`,
        url: '/flyers'
      })
      console.warn('[flyers] windows failed', error)
    }
    try {
      const purge = await purgeExpiredFlyerImages()
      if (purge.purged || purge.orphans) {
        console.log(`[flyers] ${trigger} purge images`, purge.purged, 'orphans=', purge.orphans, 'today=', purge.today)
      }
    } catch (err) {
      console.warn('[flyers] purge failed', err instanceof Error ? err.message : err)
    }
    return out
  })

  if (skipConnect()) {
    console.log('[wa] bootstrap skipped (local profile / WA_SKIP_CONNECT)')
    return
  }
  ensureWa().catch((err) => {
    console.warn('[wa] bootstrap:', err instanceof Error ? err.message : err)
  })
})
