/**
 * Чаты групп/комитетов с админом сайта.
 */
import { randomUUID } from 'node:crypto'
import {
  mkdirSync, readFileSync, writeFileSync, existsSync
} from 'node:fs'
import { resolve, dirname, extname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = dirname(fileURLToPath(import.meta.url))
const ROOT = resolve(__dirname, '..')
const DATA = resolve(ROOT, 'data')
const JSON_PATH = resolve(DATA, 'site-chats.json')
const FILES_DIR = resolve(DATA, 'site-chat-files')

const ALLOWED_MIME = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif'])

function loadStore() {
  try {
    if (!existsSync(JSON_PATH)) return { threads: [], messages: [] }
    const raw = JSON.parse(readFileSync(JSON_PATH, 'utf8'))
    return {
      threads: Array.isArray(raw.threads) ? raw.threads : [],
      messages: Array.isArray(raw.messages) ? raw.messages : []
    }
  } catch {
    return { threads: [], messages: [] }
  }
}

function saveStore(store) {
  mkdirSync(DATA, { recursive: true })
  writeFileSync(JSON_PATH, JSON.stringify(store, null, 2), 'utf8')
}

function mimeExt(mime) {
  if (mime === 'image/png') return '.png'
  if (mime === 'image/webp') return '.webp'
  if (mime === 'image/gif') return '.gif'
  return '.jpg'
}

function publicMessage(m) {
  if (!m) return null
  return {
    ...m,
    images: (m.imagePaths || []).map((p) => {
      const name = String(p).split(/[/\\]/).pop()
      return `/api/site-chats/${m.threadId}/files/${name}`
    })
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

export function listThreads({ orgId, role } = {}) {
  const { threads, messages } = loadStore()
  let list = threads.slice()
  if (role === 'member' && orgId) list = list.filter(t => t.orgId === orgId)
  // пустые треды (создали и не написали) в очередь не светим
  list = list.filter(t => t.lastMessageAt)
  list.sort((a, b) => String(b.lastMessageAt || '').localeCompare(String(a.lastMessageAt || '')))
  return list.map((t) => {
    const msgs = messages.filter(m => m.threadId === t.id)
    const last = msgs.slice().sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt))).at(-1)
    const openCount = msgs.filter(m => m.from === 'member' && !m.done && !m.rejected).length
    return {
      ...t,
      openCount,
      lastPreview: last
        ? {
            text: String(last.text || '').slice(0, 120),
            from: last.from,
            createdAt: last.createdAt,
            hasImages: Boolean(last.imagePaths?.length)
          }
        : null
    }
  })
}

export function getThread(id) {
  return loadStore().threads.find(t => t.id === id) || null
}

export function ensureThread({ orgId, orgLabel }) {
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
}

export function listMessages(threadId) {
  const { messages } = loadStore()
  return messages
    .filter(m => m.threadId === threadId)
    .sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)))
    .map(publicMessage)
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
export function addMessage(input) {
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
    rejectNote: ''
  }
  store.messages.push(message)
  store.threads[ti] = {
    ...store.threads[ti],
    updatedAt: now,
    lastMessageAt: now
  }
  saveStore(store)
  return publicMessage(message)
}

export function setMessageDone(messageId, { done, by }) {
  const store = loadStore()
  const i = store.messages.findIndex(m => m.id === messageId)
  if (i < 0) return null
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
  return publicMessage(store.messages[i])
}

export function setMessageRejected(messageId, { rejected, note, by }) {
  const store = loadStore()
  const i = store.messages.findIndex(m => m.id === messageId)
  if (i < 0) return null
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
  return publicMessage(store.messages[i])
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
