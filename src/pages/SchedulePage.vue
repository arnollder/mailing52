<script setup lang="ts">
import { computed, nextTick, onMounted, ref } from 'vue'
import { Check, CircleAlert, Maximize2, Megaphone, RefreshCw, X } from 'lucide-vue-next'
import PageShell from '@/components/PageShell.vue'
import { useToast } from '@/composables/useToast'
import { apiFetch } from '@/composables/useAuth'
import { channelMeta, type Channel } from '@/data/mock'
import { moscowYmd } from '@/utils/moscow'

const toast = useToast()

type ChannelResult = { ok?: boolean, error?: string, dryRun?: boolean }
type PackResults = {
  meditation?: Record<string, ChannelResult>
  schedule?: Record<string, ChannelResult>
} | Record<string, ChannelResult>

const loading = ref(false)
const sending = ref(false)
const scheduleText = ref('')
const meditationText = ref('')
const meditationTitle = ref('')
const dayName = ref('')
const count = ref(0)
const source = ref('')
const warning = ref('')
const error = ref('')
const statusError = ref('')
const status = ref<{
  lastRunAt?: string | null
  lastTrigger?: string | null
  lastOk?: boolean | null
  allOk?: boolean | null
  error?: string | null
  dryRun?: boolean | null
  dryRunEnv?: boolean | null
  results?: PackResults | null
  dayName?: string | null
  source?: string | null
  meditationTitle?: string | null
} | null>(null)

const channels = ref<Channel[]>(['telegram', 'max', 'whatsapp'])
const allChannels: Channel[] = ['telegram', 'max', 'whatsapp']
const expanded = ref<'meditation' | 'schedule' | null>(null)
const expandDialog = ref<HTMLDialogElement | null>(null)

const expandedTitle = computed(() =>
  expanded.value === 'meditation' ? '1. Медитация' : '2. Расписание'
)
const expandedText = computed(() =>
  expanded.value === 'meditation' ? meditationText.value : scheduleText.value
)

async function openExpand(which: 'meditation' | 'schedule') {
  expanded.value = which
  await nextTick()
  expandDialog.value?.showModal()
}

function closeExpand() {
  expandDialog.value?.close()
}

function onExpandClose() {
  expanded.value = null
}

const dryRunActive = computed(() => Boolean(status.value?.dryRunEnv || status.value?.dryRun))
const canSend = computed(() => Boolean(scheduleText.value || meditationText.value))

type ChannelRunRow = {
  key: string
  label: string
  ok: boolean
}

function sortChannelEntries(entries: [string, ChannelResult][]) {
  return entries.slice().sort((a, b) => {
    const ia = allChannels.indexOf(a[0] as Channel)
    const ib = allChannels.indexOf(b[0] as Channel)
    return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib)
  })
}

function formatRunWhen(iso: string) {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso
  const time = d.toLocaleTimeString('ru-RU', {
    timeZone: 'Europe/Moscow',
    hour: '2-digit',
    minute: '2-digit'
  })
  const ymd = moscowYmd(d)
  const today = moscowYmd()
  if (ymd === today) return `сегодня в ${time}`
  const [year, month, day] = today.split('-').map(Number)
  const yesterday = moscowYmd(new Date(Date.UTC(year, month - 1, day - 1, 12)))
  if (ymd === yesterday) return `вчера в ${time}`
  const date = d.toLocaleDateString('ru-RU', {
    timeZone: 'Europe/Moscow',
    day: 'numeric',
    month: 'long'
  })
  return `${date} в ${time}`
}

function flattenResults(results: PackResults | null | undefined): [string, ChannelResult][] {
  if (!results) return []
  if ('meditation' in results || 'schedule' in results) {
    const pack = results as { meditation?: Record<string, ChannelResult>, schedule?: Record<string, ChannelResult> }
    const out: [string, ChannelResult][] = []
    for (const [ch, r] of Object.entries(pack.meditation || {})) out.push([`мед/${channelMeta[ch as Channel]?.label || ch}`, r])
    for (const [ch, r] of Object.entries(pack.schedule || {})) out.push([`расп/${channelMeta[ch as Channel]?.label || ch}`, r])
    return out
  }
  return Object.entries(results as Record<string, ChannelResult>)
    .map(([k, v]) => [channelMeta[k as Channel]?.label || k, v])
}

function channelRunRows(results: PackResults | null | undefined): ChannelRunRow[] {
  if (!results) return []
  const nested = 'meditation' in results || 'schedule' in results
  const packs = nested
    ? [
        (results as { meditation?: Record<string, ChannelResult> }).meditation || {},
        (results as { schedule?: Record<string, ChannelResult> }).schedule || {}
      ]
    : [results as Record<string, ChannelResult>]
  const byChannel = new Map<string, boolean>()
  for (const pack of packs) {
    for (const [ch, r] of Object.entries(pack)) {
      const prev = byChannel.get(ch)
      byChannel.set(ch, (prev ?? true) && Boolean(r?.ok))
    }
  }
  return sortChannelEntries([...byChannel.entries()].map(([ch, ok]) => [ch, { ok }])).map(([ch, r]) => ({
    key: ch,
    label: channelMeta[ch as Channel]?.label || ch,
    ok: Boolean(r?.ok)
  }))
}

const lastRunRows = computed(() => channelRunRows(status.value?.results))
const failedRunRows = computed(() => lastRunRows.value.filter(r => !r.ok))
const runVerdict = computed(() => {
  const rows = lastRunRows.value
  if (!rows.length) return null
  const okCount = rows.filter(r => r.ok).length
  if (okCount === rows.length) return 'all'
  if (okCount === 0) return 'none'
  return 'partial'
})
const runHeadline = computed(() => {
  if (runVerdict.value === 'all') {
    if (status.value?.dryRun) return 'Пробный прогон прошёл'
    const sentAll = allChannels.every(ch => lastRunRows.value.some(row => row.key === ch && row.ok))
    return sentAll ? 'Ушло во все каналы' : 'Ушло'
  }
  if (runVerdict.value === 'partial') return 'Ушло частично'
  if (runVerdict.value === 'none') return 'Ничего не ушло'
  return ''
})
const statusLine = computed(() => {
  if (statusError.value) return 'Статус не загрузился'
  const s = status.value
  if (!s?.lastRunAt) return 'Ещё не отправляли'
  const when = formatRunWhen(s.lastRunAt)
  const trig = s.lastTrigger === 'cron' ? 'по расписанию' : 'вручную'
  const flat = flattenResults(s.results)
  const allOk = s.allOk === true || (s.allOk == null && s.lastOk === true)
  const anyFail = flat.some(([, r]) => !r?.ok)
  const anyOk = flat.some(([, r]) => r?.ok)
  const verdict = allOk ? 'всё ушло' : anyFail && anyOk ? 'частично' : 'не ушло'
  const dry = s.dryRun ? ' · пробный прогон' : ''
  return `${when} · ${trig} · ${verdict}${dry}`
})

function toggleChannel(c: Channel) {
  const i = channels.value.indexOf(c)
  if (i >= 0) channels.value.splice(i, 1)
  else channels.value.push(c)
}

async function loadPreview() {
  loading.value = true
  error.value = ''
  warning.value = ''
  try {
    const res = await apiFetch('/api/schedule/preview')
    const data = await res.json().catch(() => ({})) as {
      ok?: boolean
      text?: string
      dayName?: string
      count?: number
      source?: string
      warning?: string
      error?: string
      meditation?: { text?: string, title?: string, warning?: string }
      digest?: { text?: string, dayName?: string, count?: number, source?: string }
      status?: typeof status.value
    }
    if (!res.ok || !data.ok) {
      error.value = data.error || `HTTP ${res.status}`
      return
    }
    scheduleText.value = data.digest?.text || data.text || ''
    meditationText.value = data.meditation?.text || ''
    meditationTitle.value = data.meditation?.title || ''
    dayName.value = data.digest?.dayName || data.dayName || ''
    count.value = data.digest?.count || data.count || 0
    source.value = data.digest?.source || data.source || ''
    warning.value = data.warning || ''
  } catch (err) {
    error.value = err instanceof Error ? err.message : 'сеть'
  } finally {
    loading.value = false
  }
}

async function loadStatus() {
  statusError.value = ''
  try {
    const res = await apiFetch('/api/schedule/status')
    const data = await res.json().catch(() => ({})) as { ok?: boolean, status?: typeof status.value, error?: string }
    if (!res.ok || !data.ok) {
      statusError.value = data.error || `HTTP ${res.status}`
      return
    }
    status.value = data.status || null
  } catch (err) {
    statusError.value = err instanceof Error ? err.message : 'сеть'
  }
}

async function sendNow() {
  if (!channels.value.length) {
    toast.add({ title: 'Выбери канал', tone: 'warning' })
    return
  }
  sending.value = true
  try {
    const res = await apiFetch('/api/schedule/send', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ channels: channels.value, trigger: 'manual' })
    })
    const data = await res.json().catch(() => ({})) as {
      ok?: boolean
      allOk?: boolean
      error?: string
      dryRun?: boolean
      digest?: { text?: string, count?: number, dayName?: string, source?: string }
      meditation?: { text?: string, title?: string }
      results?: PackResults
      status?: typeof status.value
    }
    if (data.digest?.text) {
      scheduleText.value = data.digest.text
      count.value = data.digest.count || 0
      dayName.value = data.digest.dayName || dayName.value
      source.value = data.digest.source || source.value
    }
    if (data.meditation?.text) {
      meditationText.value = data.meditation.text
      meditationTitle.value = data.meditation.title || meditationTitle.value
    }
    if (data.status) status.value = data.status

    const parts = flattenResults(data.results)
      .map(([k, v]) => `${k}: ${v.ok ? 'ok' : (v.error || 'fail')}`)

    if (!res.ok || !data.ok) {
      toast.add({
        title: 'Не ушло',
        description: parts.join(' · ') || data.error || `HTTP ${res.status}`,
        tone: 'error'
      })
      return
    }
    toast.add({
      title: data.dryRun ? 'Dry-run ok' : (data.allOk ? 'Утренний pack ушёл' : 'Ушло частично'),
      description: parts.join(' · '),
      tone: data.allOk ? 'success' : 'warning'
    })
  } catch (err) {
    toast.add({
      title: 'Сеть / API',
      description: err instanceof Error ? err.message : 'ошибка',
      tone: 'error'
    })
  } finally {
    sending.value = false
    await loadStatus()
  }
}

async function refreshAll() {
  await Promise.all([loadPreview(), loadStatus()])
}

onMounted(() => {
  refreshAll()
})
</script>

<template>
  <PageShell title="Расписание">
    <template #toolbar>
      <div class="ms-auto flex min-w-0 flex-wrap items-center justify-end gap-2">
        <button
          type="button"
          class="btn btn-ghost btn-sm"
          :disabled="loading"
          @click="refreshAll"
        >
          <RefreshCw
            class="size-3.5"
            :class="loading ? 'animate-spin' : ''"
          />
          Обновить
        </button>
        <button
          type="button"
          class="btn btn-primary btn-sm"
          :disabled="sending || loading || !canSend"
          @click="sendNow"
        >
          <Megaphone class="size-3.5" />
          {{ sending ? 'Отправка…' : 'Отправить сейчас' }}
        </button>
      </div>
    </template>

    <div class="desk-page-enter mx-auto flex w-full max-w-5xl flex-col gap-5 p-4 sm:p-6">
      <div class="desk-surface-soft rounded-2xl px-5 py-4">
        <p
          v-if="dryRunActive"
          class="mb-3 rounded-xl bg-warning/15 px-3 py-2 text-xs font-medium text-warning ring-1 ring-warning/40"
        >
          SCHEDULE_DRY_RUN — в чаты не уходит
        </p>
        <p class="text-sm font-medium">
          Утро 06:00 · медитация + расписание
        </p>
        <p class="mt-2 text-xs text-[var(--desk-muted)]">
          Последний запуск: {{ statusLine }}
          <span v-if="dayName"> · {{ dayName }}</span>
          <span v-if="count"> · {{ count }} собр.</span>
          <span v-if="source"> · {{ source }}</span>
        </p>
        <p
          v-if="warning"
          class="mt-2 text-xs text-warning"
        >
          Кэш/предупреждение: {{ warning }}
        </p>
        <p
          v-if="error"
          class="mt-2 text-xs text-ember-400"
        >
          {{ error }}
        </p>
        <p
          v-if="status?.error && status.allOk === false && !failedRunRows.length"
          class="mt-2 text-xs text-ember-400"
        >
          Ошибка запуска: {{ status.error }}
        </p>
        <div
          v-if="lastRunRows.length"
          class="mt-3 rounded-2xl px-3.5 py-3 ring-1"
          :class="runVerdict === 'all'
            ? 'bg-moss-500/10 ring-moss-500/30'
            : 'bg-ember-400/10 ring-ember-400/35'"
          :role="runVerdict === 'all' ? 'status' : 'alert'"
        >
          <div class="flex items-center gap-2.5">
            <span
              class="grid size-7 shrink-0 place-items-center rounded-full"
              :class="runVerdict === 'all' ? 'bg-moss-500/20 text-moss-400' : 'bg-ember-400/20 text-ember-400'"
            >
              <Check
                v-if="runVerdict === 'all'"
                class="size-3.5"
              />
              <CircleAlert
                v-else
                class="size-3.5"
              />
            </span>
            <p class="text-sm font-medium">
              {{ runHeadline }}
            </p>
          </div>
          <ul
            class="mt-3 flex flex-wrap gap-1.5"
            role="list"
          >
            <li
              v-for="row in lastRunRows"
              :key="row.key"
            >
              <span
                class="inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs ring-1"
                :class="row.ok
                  ? 'bg-moss-500/12 text-moss-400 ring-moss-500/25'
                  : 'bg-ember-400/12 text-ember-400 ring-ember-400/30'"
              >
                <Check
                  v-if="row.ok"
                  class="size-3"
                />
                <X
                  v-else
                  class="size-3"
                />
                {{ row.label }}
                <span class="sr-only">{{ row.ok ? 'ушло' : 'не ушло' }}</span>
              </span>
            </li>
          </ul>
        </div>
      </div>

      <div class="field">
        <span class="field-label">Куда слать</span>
        <div class="flex flex-wrap gap-2">
          <label
            v-for="c in allChannels"
            :key="c"
            class="flex cursor-pointer items-center gap-2 rounded-xl px-3 py-2 text-sm ring-1 ring-[var(--desk-line)]"
            :class="channels.includes(c) ? 'bg-moss-500/10' : ''"
          >
            <input
              type="checkbox"
              class="accent-moss-500"
              :checked="channels.includes(c)"
              @change="toggleChannel(c)"
            >
            {{ channelMeta[c].label }}
          </label>
        </div>
      </div>

      <div class="desk-surface rounded-2xl p-4 sm:p-5">
        <div class="mb-3 flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
          <h2 class="font-display text-sm font-semibold">
            1. Медитация
          </h2>
          <div class="flex items-center gap-2">
            <span class="text-[11px] text-[var(--desk-muted)]">
              {{ meditationTitle || '—' }} · {{ meditationText.length }} симв.
            </span>
            <button
              type="button"
              class="btn btn-ghost btn-sm"
              aria-label="Развернуть медитацию на весь экран"
              title="На весь экран"
              @click="openExpand('meditation')"
            >
              <Maximize2 class="size-3.5" />
            </button>
          </div>
        </div>
        <pre
          class="max-h-40 overflow-auto whitespace-pre-wrap break-words rounded-xl bg-[var(--desk-elevated)] px-4 py-3 text-sm leading-relaxed ring-1 ring-[var(--desk-line)] sm:max-h-48"
        >{{ loading && !meditationText ? 'Загружаю…' : meditationText || 'Пусто' }}</pre>
      </div>

      <div class="desk-surface rounded-2xl p-4 sm:p-5">
        <div class="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h2 class="font-display text-sm font-semibold">
            2. Расписание
          </h2>
          <div class="flex items-center gap-2">
            <span class="text-[11px] text-[var(--desk-muted)]">
              plain-превью · {{ scheduleText.length }} симв.
            </span>
            <button
              type="button"
              class="btn btn-ghost btn-sm"
              aria-label="Развернуть расписание на весь экран"
              title="На весь экран"
              @click="openExpand('schedule')"
            >
              <Maximize2 class="size-3.5" />
            </button>
          </div>
        </div>
        <pre
          class="max-h-48 overflow-auto whitespace-pre-wrap break-words rounded-xl bg-[var(--desk-elevated)] px-4 py-3 text-sm leading-relaxed ring-1 ring-[var(--desk-line)] sm:max-h-56"
        >{{ loading && !scheduleText ? 'Загружаю…' : scheduleText || 'Пусто' }}</pre>
      </div>
    </div>

    <dialog
      ref="expandDialog"
      class="schedule-expand"
      aria-labelledby="schedule-expand-title"
      @close="onExpandClose"
    >
      <div class="flex h-full min-h-0 flex-col bg-[var(--desk-bg)] text-[var(--desk-ink)]">
        <div class="flex shrink-0 items-center justify-between gap-3 border-b border-[var(--desk-line)] px-4 py-3">
          <h2
            id="schedule-expand-title"
            class="font-display text-base font-semibold"
          >
            {{ expandedTitle }}
          </h2>
          <button
            type="button"
            class="btn btn-ghost btn-sm"
            aria-label="Закрыть"
            @click="closeExpand"
          >
            <X class="size-4" />
            Закрыть
          </button>
        </div>
        <pre
          class="min-h-0 flex-1 overflow-auto whitespace-pre-wrap break-words px-4 py-4 text-sm leading-relaxed"
        >{{ expandedText || 'Пусто' }}</pre>
      </div>
    </dialog>
  </PageShell>
</template>

<style scoped>
.schedule-expand {
  width: 100vw;
  height: 100dvh;
  max-width: none;
  max-height: none;
  margin: 0;
  border: 0;
  padding: 0;
  background: var(--desk-bg);
  color: var(--desk-ink);
}

.schedule-expand::backdrop {
  background: var(--desk-overlay);
  overflow: hidden;
  overscroll-behavior: contain;
}

.schedule-expand:modal {
  overscroll-behavior: contain;
}
</style>
