/**
 * Предложения срочных сообщений + модерация.
 */
import { randomUUID } from 'node:crypto'
import { resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { readJsonFile, writeJsonFile, withLock } from './json-store.mjs'

const __dirname = dirname(fileURLToPath(import.meta.url))
const ROOT = resolve(__dirname, '..')
const DATA = resolve(ROOT, 'data')
const JSON_PATH = resolve(DATA, 'urgent-proposals.json')

function loadList() {
  const raw = readJsonFile(JSON_PATH, [])
  if (!Array.isArray(raw)) {
    throw Object.assign(new Error('битый json urgent-proposals.json — запись остановлена'), { status: 500 })
  }
  return raw
}

function saveList(list) {
  writeJsonFile(JSON_PATH, list)
}

function withUrgent(fn) {
  return withLock(JSON_PATH, fn)
}

export function listUrgentProposals({ orgId, role } = {}) {
  let list = loadList().slice().sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
  if (role === 'member') list = list.filter(i => Boolean(orgId) && i.orgId === orgId)
  return list
}

function sameChannels(a, b) {
  const left = [...(a || [])].map(String).sort().join(',')
  const right = [...(b || [])].map(String).sort().join(',')
  return left === right
}

function findRecentDuplicateLocked(list, { orgId, text, channels }) {
  const cutoff = Date.now() - 90_000
  return list.find((item) => {
    if (item.orgId !== orgId) return false
    if (String(item.text || '') !== text) return false
    if (!sameChannels(item.channels, channels)) return false
    if (item.status !== 'sending' && item.status !== 'sent') return false
    const at = Date.parse(item.createdAt || '')
    return Number.isFinite(at) && at >= cutoff
  }) || null
}

/**
 * @param {{ text: string, channels: string[], orgId: string, orgLabel: string, createdByRole: string, status?: string }} input
 */
export async function createUrgentProposal(input) {
  return withUrgent(() => createUrgentProposalLocked(input))
}

function createUrgentProposalLocked(input) {
  const text = String(input.text || '').trim()
  if (text.length < 5) throw Object.assign(new Error('Текст слишком короткий'), { status: 400 })
  if (!Array.isArray(input.channels) || !input.channels.length) {
    throw Object.assign(new Error('Не выбран канал'), { status: 400 })
  }
  const list = loadList()
  if (input.status === 'sending') {
    const dup = findRecentDuplicateLocked(list, {
      orgId: input.orgId,
      text,
      channels: input.channels
    })
    if (dup) {
      throw Object.assign(new Error('это срочное уже отправляли только что'), { status: 409, item: dup })
    }
  }
  const now = new Date().toISOString()
  const mailRole = input.createdByRole === 'operator'
    || input.createdByRole === 'digital'
    || input.createdByRole === 'mailer'
    || input.createdByRole === 'dev'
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
  list.unshift(item)
  saveList(list)
  return item
}

export async function updateUrgentProposal(id, patch) {
  return withUrgent(() => updateUrgentProposalLocked(id, patch))
}

function updateUrgentProposalLocked(id, patch) {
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

export async function moderateUrgent(id, { action, note, text, channels, by }) {
  return withUrgent(() => {
    const item = loadList().find(i => i.id === id) || null
    if (!item) return null
    if (item.status !== 'pending' && action !== 'edit') {
      throw Object.assign(new Error('уже обработано'), { status: 400 })
    }
    if (action === 'approve' && item.status === 'approved') {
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
    return updateUrgentProposalLocked(id, patch)
  })
}
