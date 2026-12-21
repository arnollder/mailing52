export type Channel = 'telegram' | 'max' | 'whatsapp'

export const channelMeta: Record<Channel, { label: string, short: string }> = {
  telegram: { label: 'Telegram', short: 'TG' },
  max: { label: 'MAX', short: 'MX' },
  whatsapp: { label: 'WhatsApp', short: 'WA' }
}
