/**
 * Простые окна в памяти процесса. Рестарт API сбрасывает счётчики.
 */

const buckets = new Map()

function prune(now) {
  if (buckets.size < 2000) return
  for (const [key, row] of buckets) {
    if (now - row.start >= row.windowMs) buckets.delete(key)
  }
}

export function tooMany(key, { max, windowMs }) {
  const now = Date.now()
  prune(now)
  const row = buckets.get(key)
  if (!row || now - row.start >= windowMs) return false
  return row.n >= max
}

export function hit(key, { max, windowMs }) {
  const now = Date.now()
  prune(now)
  let row = buckets.get(key)
  if (!row || now - row.start >= windowMs) {
    row = { start: now, n: 0, windowMs }
    buckets.set(key, row)
  }
  row.n += 1
  return row.n > max
}

export function clearHits(key) {
  buckets.delete(key)
}

export const LOGIN_LIMIT = { max: 12, windowMs: 15 * 60_000 }
export const URGENT_LIMIT = { max: 6, windowMs: 15 * 60_000 }
export const SEND_LIMIT = { max: 20, windowMs: 60 * 60_000 }
