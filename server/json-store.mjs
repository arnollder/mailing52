/**
 * JSON на диске: атомарная запись (tmp+rename) и очередь на файл.
 * Битый файл больше не читаем как пустой список — иначе следующая запись его сотрёт.
 */
import {
  mkdirSync, readFileSync, writeFileSync, existsSync, renameSync, unlinkSync
} from 'node:fs'
import { dirname } from 'node:path'

const chains = new Map()

export function withLock(key, fn) {
  const prev = chains.get(key) || Promise.resolve()
  const run = prev.then(() => fn(), () => fn())
  chains.set(key, run.then(() => undefined, () => undefined))
  return run
}

export function readJsonFile(path, fallback) {
  if (!existsSync(path)) return fallback
  let raw
  try {
    raw = readFileSync(path, 'utf8')
  } catch (err) {
    throw Object.assign(new Error('не прочитался файл данных'), { status: 500, cause: err })
  }
  if (!String(raw).trim()) return fallback
  try {
    return JSON.parse(raw)
  } catch (err) {
    throw Object.assign(new Error('битый json данных — запись остановлена'), { status: 500, cause: err })
  }
}

export function writeJsonFile(path, data) {
  mkdirSync(dirname(path), { recursive: true })
  const tmp = `${path}.${process.pid}.${Date.now()}.tmp`
  try {
    writeFileSync(tmp, `${JSON.stringify(data, null, 2)}\n`, { encoding: 'utf8', mode: 0o640 })
    renameSync(tmp, path)
  } catch (err) {
    try { unlinkSync(tmp) } catch { /* ignore */ }
    throw err
  }
}
