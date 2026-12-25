/**
 * Публичные результаты отправки: только ok / dryRun / error, без chatId/jid.
 */

export function sanitizeSendError(error) {
  return String(error || 'ошибка отправки')
    .replace(/\bгруппе\s+[\w.-]+@g\.us\b/gi, 'группе WhatsApp')
    .replace(/\b[\w.-]+@g\.us\b/gi, 'группа')
    .replace(/\b-?\d{5,}@(?:s\.whatsapp\.net|lid)\b/gi, 'контакт')
}

function publicChannelResult(value) {
  if (!value || typeof value !== 'object') return value
  return {
    ok: Boolean(value.ok),
    ...(value.dryRun ? { dryRun: true } : {}),
    ...(value.ok ? {} : { error: sanitizeSendError(value.error) })
  }
}

export function publicChannelResults(results) {
  if (!results || typeof results !== 'object') return results
  const out = {}
  for (const [key, value] of Object.entries(results)) {
    out[key] = publicChannelResult(value)
  }
  return out
}

export function publicSendResults(results) {
  if (!results || typeof results !== 'object') return results
  if (results.meditation || results.schedule) {
    return {
      meditation: publicChannelResults(results.meditation),
      schedule: publicChannelResults(results.schedule)
    }
  }
  return publicChannelResults(results)
}

export function publicFlyerSendResults(sendResults) {
  if (!sendResults || typeof sendResults !== 'object') return sendResults
  const out = {}
  for (const [window, channels] of Object.entries(sendResults)) {
    out[window] = publicChannelResults(channels)
  }
  return out
}
