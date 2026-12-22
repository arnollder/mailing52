/** Подпись группы/комитета к исходящему срочному тексту. Держать в синхроне с server/org-prefix.mjs */
export function withOrgPrefix(text: string, label?: string | null) {
  const body = String(text || '').trim()
  const org = String(label || '').trim()
  if (!org) return body
  const prefixed = `${org}: `
  if (body.startsWith(prefixed) || body.startsWith(`${org}\n`)) return body
  return `${prefixed}${body}`
}
