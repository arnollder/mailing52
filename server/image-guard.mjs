/**
 * Картинки: тип только по magic bytes, без доверия к mime/имени файла.
 */

const JPEG = { mime: 'image/jpeg', ext: '.jpg' }
const PNG = { mime: 'image/png', ext: '.png' }
const GIF = { mime: 'image/gif', ext: '.gif' }
const WEBP = { mime: 'image/webp', ext: '.webp' }

export function detectImage(buffer) {
  if (!buffer || buffer.length < 12) return null
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return JPEG
  if (
    buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47
    && buffer[4] === 0x0d && buffer[5] === 0x0a && buffer[6] === 0x1a && buffer[7] === 0x0a
  ) return PNG
  if (
    buffer[0] === 0x47 && buffer[1] === 0x49 && buffer[2] === 0x46 && buffer[3] === 0x38
    && (buffer[4] === 0x37 || buffer[4] === 0x39) && buffer[5] === 0x61
  ) return GIF
  if (
    buffer[0] === 0x52 && buffer[1] === 0x49 && buffer[2] === 0x46 && buffer[3] === 0x46
    && buffer[8] === 0x57 && buffer[9] === 0x45 && buffer[10] === 0x42 && buffer[11] === 0x50
  ) return WEBP
  return null
}

export function assertImage(file) {
  const detected = detectImage(file?.buffer)
  if (!detected) {
    throw Object.assign(new Error('только jpeg/png/webp/gif'), { status: 400 })
  }
  return detected
}

export function imageContentType(filePath, buffer) {
  const detected = detectImage(buffer)
  if (detected) return detected.mime
  const lower = String(filePath || '').toLowerCase()
  if (lower.endsWith('.png')) return 'image/png'
  if (lower.endsWith('.webp')) return 'image/webp'
  if (lower.endsWith('.gif')) return 'image/gif'
  return 'image/jpeg'
}
