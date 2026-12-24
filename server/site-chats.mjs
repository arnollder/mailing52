/**
 * Чаты групп/комитетов с админом сайта.
 */
import { randomUUID } from 'node:crypto'
import {
  mkdirSync, writeFileSync, existsSync, unlinkSync
} from 'node:fs'
import { resolve, dirname, extname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { readJsonFile, writeJsonFile, withLock } from './json-store.mjs'

const __dirname = dirname(fileURLToPath(import.meta.url))
const ROOT = resolve(__dirname, '..')
const DATA = resolve(ROOT, 'data')
const JSON_PATH = resolve(DATA, 'site-chats.json')
const FILES_DIR = resolve(DATA, 'site-chat-files')

const ALLOWED_MIME = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif'])

function loadStore() {
  const raw = readJsonFile(JSON_PATH, { threads: [], messages: [] })
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw Object.assign(new Error('битый json site-chats.json — запись остановлена'), { status: 500 })
  }
  return {
    threads: Array.isArray(raw.threads) ? raw.threads : [],
    messages: Array.isArray(raw.messages) ? raw.messages : []
  }
}

function saveStore(store) {
  writeJsonFile(JSON_PATH, store)
}

function withChats(fn) {
  return withLock(JSON_PATH, fn)
}

function mimeExt(mime) {
  if (mime === 'image/png') return '.png'
  if (mime === 'image/webp') return '.webp'
  if (mime === 'image/gif') return '.gif'
  return '.jpg'
}

function principalKey(principal) {
  if (!principal?.role || !principal?.orgId) return ''
  return `${principal.role}:${principal.orgId}`
}

function isDeletedForAll(m) {
  return Boolean(m?.deletedForAll)
}

function isHiddenFor(m, principal) {
  if (!m || isDeletedForAll(m)) return true
  const key = principalKey(principal)
  return Boolean(key && Array.isArray(m.deletedFor) && m.deletedFor.includes(key))
}

function isOwnMessage(principal, message, thread) {
  if (!principal || !message || !thread) return false
  if (principal.role === 'member') {
    return message.from === 'member' && thread.orgId === principal.orgId
  }
  if (principal.role === 'site_admin') return message.from === 'site_admin'
  if (principal.role === 'digital') return message.from === 'digital'
  return false
}

function readMap(message) {
  return message?.readBy && typeof message.readBy === 'object' && !Array.isArray(message.readBy)
    ? message.readBy
    : {}
}

function hasReceipts(message) {
  return Boolean(
    message
    && Object.prototype.hasOwnProperty.call(message, 'readBy')
    && message.readBy
    && typeof message.readBy === 'object'
    && !Array.isArray(message.readBy)
  )
}

function isCounterpartMessage(message, principal) {
  if (!message || !principal) return false
  if (principal.role === 'member') return message.from !== 'member'
  if (principal.role === 'digital' || principal.role === 'site_admin') return message.from === 'member'
  return false
}

function counterpartReadAt(message, thread) {
  if (!hasReceipts(message)) return message?.createdAt || 'legacy'
  const readBy = readMap(message)
  if (message?.from === 'member') {
    const stamps = Object.entries(readBy)
      .filter(([key]) => key.startsWith('digital:') || key.startsWith('site_admin:'))
      .map(([, at]) => String(at || ''))
      .filter(Boolean)
      .sort()
    return stamps[0] || null
  }
  const memberKey = thread?.orgId ? `member:${thread.orgId}` : ''
  return memberKey && readBy[memberKey] ? String(readBy[memberKey]) : null
}

function isUnreadFor(message, thread, principal) {
  if (!message || !thread || !principal) return false
  if (!hasReceipts(message)) return false
  if (!isCounterpartMessage(message, principal)) return false
  const key = principalKey(principal)
  return Boolean(key && !readMap(message)[key])
}

function publicMessage(m, thread) {
  if (!m) return null
  const {
    imagePaths,
    deletedFor,
    deletedForAll,
    deletedForAllAt,
    readBy: _readBy,
    ...rest
  } = m
  const readAt = counterpartReadAt(m, thread)
  return {
    ...rest,
    read: Boolean(readAt),
    readAt,
    images: (imagePaths || []).map((p) => {
      const name = String(p).split(/[/\\]/).pop()
      return `/api/site-chats/${m.threadId}/files/${name}`
    })
  }
}

function visibleMessages(messages, threadId, principal) {
  return messages
    .filter(m => m.threadId === threadId && !isHiddenFor(m, principal))
    .sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)))
}

function refreshThreadActivity(store, threadId) {
  const ti = store.threads.findIndex(t => t.id === threadId)
  if (ti < 0) return
  const live = store.messages
    .filter(m => m.threadId === threadId && !isDeletedForAll(m))
    .sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)))
  const last = live.at(-1) || null
  store.threads[ti] = {
    ...store.threads[ti],
    lastMessageAt: last?.createdAt || null,
    updatedAt: last?.createdAt || store.threads[ti].updatedAt
  }
}

function unlinkMessageFiles(message) {
  for (const p of message?.imagePaths || []) {
    const name = String(p).split(/[/\\]/).pop()
    const path = resolveChatFilePath(message.threadId, name)
    if (!path) continue
    try { unlinkSync(path) } catch { /* already gone */ }
  }
}

function validateFiles(files) {
  for (const f of files || []) {
    if (!f?.buffer?.length) continue
    const mime = f.mime || ''
    const okExt = /\.(jpe?g|png|webp|gif)$/i.test(f.filename || '')
    const okMime = ALLOWED_MIME.has(mime)
    if (mime && mime !== 'application/octet-stream' && !okMime) {
      throw Object.assign(new Error('только jpeg/png/webp/gif'), { status: 400 })
    }
    if (!okMime && !okExt) {
      throw Object.assign(new Error('только jpeg/png/webp/gif'), { status: 400 })
    }
  }
}

export function listThreads(principal = {}) {
  const { threads, messages } = loadStore()
  const { orgId, role } = principal
  let list = threads.slice()
  if (role === 'member' && orgId) list = list.filter(t => t.orgId === orgId)
  list = list.filter((t) => messages.some(m => m.threadId === t.id && !isDeletedForAll(m)))
  return list.map((t) => {
    const visible = visibleMessages(messages, t.id, principal)
    const last = visible.at(-1) || null
    const openCount = visible.filter(m => m.from === 'member' && !m.done && !m.rejected).length
    const unreadCount = visible.filter(m => isUnreadFor(m, t, principal)).length
    const lastLiveAt = messages
      .filter(m => m.threadId === t.id && !isDeletedForAll(m))
      .map(m => m.createdAt)
      .sort()
      .at(-1) || t.lastMessageAt
    return {
      ...t,
      lastMessageAt: lastLiveAt,
      openCount,
      unreadCount,
      lastPreview: last
        ? {
            text: String(last.text || '').slice(0, 120),
            from: last.from,
            createdAt: last.createdAt,
            hasImages: Boolean(last.imagePaths?.length)
          }
        : null
    }
  }).sort((a, b) => String(b.lastMessageAt || '').localeCompare(String(a.lastMessageAt || '')))
}

export function getThread(id) {
  return loadStore().threads.find(t => t.id === id) || null
}

export async function ensureThread({ orgId, orgLabel }) {
  return withChats(() => {
    const store = loadStore()
    let thread = store.threads.find(t => t.orgId === orgId)
    if (thread) return thread
    const now = new Date().toISOString()
    thread = {
      id: randomUUID().slice(0, 8),
      orgId,
      orgLabel: orgLabel || orgId,
      createdAt: now,
      updatedAt: now,
      lastMessageAt: null
    }
    store.threads.unshift(thread)
    saveStore(store)
    return thread
  })
}

export function listMessages(threadId, principal) {
  const { threads, messages } = loadStore()
  const thread = threads.find(t => t.id === threadId) || null
  return visibleMessages(messages, threadId, principal).map(m => publicMessage(m, thread))
}

export async function markThreadRead(threadId, principal) {
  return withChats(() => markThreadReadLocked(threadId, principal))
}

function markThreadReadLocked(threadId, principal) {
  const store = loadStore()
  const thread = store.threads.find(t => t.id === threadId)
  if (!thread || !canAccessThread(principal, thread)) return 0
  const key = principalKey(principal)
  if (!key) return 0
  const now = new Date().toISOString()
  let changed = 0
  for (let i = 0; i < store.messages.length; i += 1) {
    const message = store.messages[i]
    if (message.threadId !== threadId || isHiddenFor(message, principal)) continue
    if (!isUnreadFor(message, thread, principal)) continue
    store.messages[i] = {
      ...message,
      readBy: { ...readMap(message), [key]: now }
    }
    changed += 1
  }
  if (changed) saveStore(store)
  return changed
}

/**
 * @param {{
 *   threadId: string,
 *   from: string,
 *   authorLabel: string,
 *   text?: string,
 *   files?: Array<{ buffer: Buffer, filename: string, mime: string }>
 * }} input
 */
export async function addMessage(input) {
  return withChats(() => addMessageLocked(input))
}

function addMessageLocked(input) {
  const text = String(input.text || '').trim()
  const files = (input.files || []).filter(f => f?.buffer?.length)
  if (!text && !files.length) {
    throw Object.assign(new Error('нужен текст или картинка'), { status: 400 })
  }
  validateFiles(files)

  const store = loadStore()
  const ti = store.threads.findIndex(t => t.id === input.threadId)
  if (ti < 0) throw Object.assign(new Error('чат не найден'), { status: 404 })

  const id = randomUUID().slice(0, 8)
  const now = new Date().toISOString()
  /** @type {string[]} */
  const imagePaths = []

  if (files.length) {
    const dir = join(FILES_DIR, input.threadId)
    mkdirSync(dir, { recursive: true })
    files.forEach((f, idx) => {
      const ext = extname(f.filename) || mimeExt(f.mime)
      const name = `${id}-${idx}${ext}`
      writeFileSync(join(dir, name), f.buffer)
      imagePaths.push(`data/site-chat-files/${input.threadId}/${name}`)
    })
  }

  const message = {
    id,
    threadId: input.threadId,
    from: input.from,
    authorLabel: input.authorLabel,
    text,
    imagePaths,
    createdAt: now,
    done: false,
    doneAt: null,
    doneBy: null,
    rejected: false,
    rejectedAt: null,
    rejectedBy: null,
    rejectNote: '',
    readBy: {}
  }
  store.messages.push(message)
  store.threads[ti] = {
    ...store.threads[ti],
    updatedAt: now,
    lastMessageAt: now
  }
  saveStore(store)
  return publicMessage(message, store.threads[ti])
}

export async function setMessageDone(messageId, { done, by }) {
  return withChats(() => setMessageDoneLocked(messageId, { done, by }))
}

function setMessageDoneLocked(messageId, { done, by }) {
  const store = loadStore()
  const i = store.messages.findIndex(m => m.id === messageId)
  if (i < 0 || isDeletedForAll(store.messages[i])) return null
  // только запросы группы — ответы админа не закрываются «Выполнено»
  if (store.messages[i].from !== 'member') {
    throw Object.assign(new Error('выполнить можно только сообщение группы'), { status: 400 })
  }
  if (store.messages[i].rejected) {
    throw Object.assign(new Error('сначала сними отклонение'), { status: 400 })
  }
  const now = new Date().toISOString()
  store.messages[i] = {
    ...store.messages[i],
    done: Boolean(done),
    doneAt: done ? now : null,
    doneBy: done ? by : null
  }
  saveStore(store)
  const thread = store.threads.find(t => t.id === store.messages[i].threadId) || null
  return publicMessage(store.messages[i], thread)
}

export async function setMessageRejected(messageId, { rejected, note, by }) {
  return withChats(() => setMessageRejectedLocked(messageId, { rejected, note, by }))
}

function setMessageRejectedLocked(messageId, { rejected, note, by }) {
  const store = loadStore()
  const i = store.messages.findIndex(m => m.id === messageId)
  if (i < 0 || isDeletedForAll(store.messages[i])) return null
  if (store.messages[i].from !== 'member') {
    throw Object.assign(new Error('отклонить можно только сообщение группы'), { status: 400 })
  }
  const on = Boolean(rejected)
  const reason = String(note || '').trim()
  if (on && !reason) {
    throw Object.assign(new Error('нужна причина отклонения'), { status: 400 })
  }
  const now = new Date().toISOString()
  store.messages[i] = {
    ...store.messages[i],
    rejected: on,
    rejectedAt: on ? now : null,
    rejectedBy: on ? by : null,
    rejectNote: on ? reason : '',
    done: on ? false : store.messages[i].done,
    doneAt: on ? null : store.messages[i].doneAt,
    doneBy: on ? null : store.messages[i].doneBy
  }
  saveStore(store)
  const thread = store.threads.find(t => t.id === store.messages[i].threadId) || null
  return publicMessage(store.messages[i], thread)
}

export async function deleteMessage(messageId, principal, scope) {
  return withChats(() => deleteMessageLocked(messageId, principal, scope))
}

function deleteMessageLocked(messageId, principal, scope) {
  if (scope !== 'self' && scope !== 'all') {
    throw Object.assign(new Error('нужен scope self или all'), { status: 400 })
  }
  const store = loadStore()
  const i = store.messages.findIndex(m => m.id === messageId)
  if (i < 0 || isDeletedForAll(store.messages[i])) {
    throw Object.assign(new Error('сообщение не найдено'), { status: 404 })
  }
  const msg = store.messages[i]
  const thread = store.threads.find(t => t.id === msg.threadId)
  if (!thread || !canAccessThread(principal, thread)) {
    throw Object.assign(new Error('нет доступа'), { status: 403 })
  }
  if (!isOwnMessage(principal, msg, thread)) {
    throw Object.assign(new Error('можно удалить только своё сообщение'), { status: 403 })
  }

  if (scope === 'self') {
    const key = principalKey(principal)
    if (!key) throw Object.assign(new Error('нет доступа'), { status: 403 })
    const deletedFor = Array.isArray(msg.deletedFor) ? msg.deletedFor.slice() : []
    if (!deletedFor.includes(key)) deletedFor.push(key)
    store.messages[i] = { ...msg, deletedFor }
    saveStore(store)
  } else {
    store.messages[i] = {
      ...msg,
      deletedForAll: true,
      deletedForAllAt: new Date().toISOString(),
      imagePaths: [],
      text: ''
    }
    refreshThreadActivity(store, msg.threadId)
    saveStore(store)
    unlinkMessageFiles(msg)
  }

  return { threadId: msg.threadId, scope }
}

export function canAccessChatFile(principal, threadId, name) {
  const { messages } = loadStore()
  const msg = messages.find((m) =>
    m.threadId === threadId
    && (m.imagePaths || []).some(p => String(p).split(/[/\\]/).pop() === name)
  )
  if (!msg || isHiddenFor(msg, principal)) return false
  return true
}

export function resolveChatFilePath(threadId, name) {
  if (!threadId || !name || name.includes('..') || name.includes('/') || name.includes('\\')) return null
  const base = resolve(FILES_DIR, threadId)
  const safe = resolve(base, name)
  if (!safe.startsWith(base + '/') && safe !== base) return null
  return existsSync(safe) ? safe : null
}

export function canAccessThread(principal, thread) {
  if (!principal || !thread) return false
  if (principal.role === 'digital' || principal.role === 'site_admin') return true
  if (principal.role === 'member') return thread.orgId === principal.orgId
  return false
}
