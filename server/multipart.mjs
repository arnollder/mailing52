/**
 * Простой multipart/form-data парсер (busboy).
 * Ждём end всех file-stream'ов до resolve.
 * @returns {Promise<{ fields: Record<string, string>, file: { buffer: Buffer, filename: string, mime: string } | null }>}
 */
import Busboy from 'busboy'

export function parseMultipart(req, { maxFileBytes = 10 * 1024 * 1024 } = {}) {
  return new Promise((resolve, reject) => {
    const ct = req.headers['content-type'] || ''
    if (!ct.includes('multipart/form-data')) {
      reject(new Error('ожидался multipart/form-data'))
      return
    }
    const fields = {}
    /** @type {{ buffer: Buffer, filename: string, mime: string } | null} */
    let file = null
    let settled = false
    let filesPending = 0
    let finished = false

    const done = (err) => {
      if (settled) return
      if (err) {
        settled = true
        reject(err)
        return
      }
      if (!finished || filesPending > 0) return
      settled = true
      resolve({ fields, file })
    }

    const bb = Busboy({
      headers: req.headers,
      limits: { files: 1, fileSize: maxFileBytes }
    })

    bb.on('file', (_name, stream, info) => {
      filesPending += 1
      const chunks = []
      let limited = false
      stream.on('data', (c) => { chunks.push(c) })
      stream.on('limit', () => { limited = true })
      stream.on('error', (err) => done(err))
      stream.on('end', () => {
        filesPending -= 1
        if (limited) {
          done(new Error(`файл больше ${Math.round(maxFileBytes / 1024 / 1024)} МБ`))
          return
        }
        file = {
          buffer: Buffer.concat(chunks),
          filename: info.filename || 'flyer.bin',
          mime: info.mimeType || 'application/octet-stream'
        }
        done()
      })
    })

    bb.on('field', (name, val) => {
      fields[name] = val
    })

    bb.on('error', (err) => done(err))

    bb.on('finish', () => {
      finished = true
      done()
    })

    req.pipe(bb)
  })
}
