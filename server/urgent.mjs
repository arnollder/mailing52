/**
 * Предложения срочных сообщений + модерация.
 */
import { randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs'
import { resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = dirname(fileURLToPath(import.meta.url))
const ROOT = resolve(__dirname, '..')
const DATA = resolve(ROOT, 'data')
const JSON_PATH = resolve(DATA, 'urgent-proposals.json')

function loadList() {
  try {
    if (!existsSync(JSON_PATH)) return []
    const raw = JSON.parse(readFileSync(JSON_PATH, 'utf8'))
    return Array.isArray(raw) ? raw : []
  } catch {
    return []
  }
}

function saveList(list) {
  mkdirSync(DATA, { recursive: true })
  writeFileSync(JSON_PATH, JSON.stringify(list, null, 2), 'utf8')
}

export function listUrgentProposals({ orgId, role } = {}) {
  let list = loadList().slice().sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
  if (role === 'member' && orgId) list = list.filter(i => i.orgId === orgId)
  return list
}

export function getUrgentProposal(id) {
  return loadList().find(i => i.id === id) || null
}

/**
 * @param {{ text: string, channels: string[], orgId: string, orgLabel: string, createdByRole: string, status?: string }} input
 */
export function createUrgentProposal(input) {
  const text = String(input.text || '').trim()
  if (text.length < 5) throw Object.assign(new Error('Текст слишком короткий'), { status: 400 })
  if (!Array.isArray(input.channels) || !input.channels.length) {
    throw Object.assign(new Error('Не выбран канал'), { status: 400 })
  }
  const now = new Date().toISOString()
  const mailRole = input.createdByRole === 'operator'
    || input.createdByRole === 'digital'
    || input.createdByRole === 'mailer'
  const status = input.status || (mailRole ? 'approved' : 'pending')
  const item = {
    id: randomUUID().slice(0, 8),
    text,
    channels: input.channels,
    status,
    orgId: input.orgId,
    orgLabel: input.orgLabel,
    createdByRole: input.createdByRole,
    moderation: null,
    sendResults: null,
    createdAt: now,
    updatedAt: now
  }
  const list = loadList()
  list.unshift(item)
  saveList(list)
  return item
}

export function updateUrgentProposal(id, patch) {
  const list = loadList()
  const i = list.findIndex(x => x.id === id)
  if (i < 0) return null
  const next = {
    ...list[i],
    ...patch,
    updatedAt: new Date().toISOString()
  }
  list[i] = next
  saveList(list)
  return next
}

export function moderateUrgent(id, { action, note, text, channels, by }) {
  const item = getUrgentProposal(id)
  if (!item) return null
  if (item.status !== 'pending' && action !== 'edit') {
    throw Object.assign(new Error('уже обработано'), { status: 400 })
  }
  const patch = {
    moderation: { by, at: new Date().toISOString(), note: note || '', action }
  }
  if (text !== undefined) patch.text = String(text).trim()
  if (channels !== undefined) patch.channels = channels
  if (action === 'reject') patch.status = 'rejected'
  if (action === 'approve') patch.status = 'approved'
  if (action === 'edit') {
    /* только правки, статус не трогаем */
  }
  return updateUrgentProposal(id, patch)
}
