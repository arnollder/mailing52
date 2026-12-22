/** Подпись группы/комитета к исходящему срочному тексту. Держать в синхроне с src/utils/orgPrefix.ts */
export function withOrgPrefix(text, label) {
  const body = String(text || '').trim()
  const org = String(label || '').trim()
  if (!org) return body
  const prefixed = `${org}: `
  if (body.startsWith(prefixed) || body.startsWith(`${org}\n`)) return body
  return `${prefixed}${body}`
}
