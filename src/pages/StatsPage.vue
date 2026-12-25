<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { RefreshCw } from 'lucide-vue-next'
import PageShell from '@/components/PageShell.vue'
import StatsDonut from '@/components/StatsDonut.vue'
import { apiFetch } from '@/composables/useAuth'

type ChannelKey = 'telegram' | 'max' | 'whatsapp'
type TabKey = 'total' | 'growth'

type LiveChannel = {
  count: number | null
  error: string | null
}

type GrowthChannel = {
  from: number | null
  to: number | null
  delta: number | null
  missing: boolean
}

type GrowthBlock = {
  label: string
  startYmd: string
  fromYmd: string | null
  toYmd: string | null
  incomplete: boolean
  missing: boolean
  periodEndYmd: string | null
  channels: Record<ChannelKey, GrowthChannel>
}

type StatsPayload = {
  today: string
  live: Record<ChannelKey, LiveChannel> & { fetchedAt?: string }
  growth: {
    current: GrowthBlock
    previous: GrowthBlock
  }
}

const CHANNELS: { key: ChannelKey, short: string, color: string }[] = [
  { key: 'telegram', short: 'TG', color: '#38bdf8' },
  { key: 'max', short: 'MAX', color: '#a78bfa' },
  { key: 'whatsapp', short: 'WA', color: '#4ade80' }
]

const TABS: { key: TabKey, label: string }[] = [
  { key: 'total', label: 'Общее' },
  { key: 'growth', label: 'Прирост' }
]

const tab = ref<TabKey>('total')
const loading = ref(false)
const error = ref('')
const stats = ref<StatsPayload | null>(null)
const tablist = ref<HTMLElement | null>(null)

const liveTotal = computed(() => {
  if (!stats.value) return null
  const nums = CHANNELS
    .map(ch => stats.value!.live[ch.key].count)
    .filter((n): n is number => n != null)
  if (!nums.length) return null
  return nums.reduce((a, b) => a + b, 0)
})

const totalSlices = computed(() =>
  CHANNELS.map(ch => ({
    key: ch.key,
    label: ch.short,
    value: stats.value?.live[ch.key].count ?? 0,
    color: ch.color
  }))
)

function growthSlices(block: GrowthBlock | undefined) {
  return CHANNELS.map(ch => ({
    key: ch.key,
    label: ch.short,
    value: Math.max(0, block?.channels[ch.key].delta ?? 0),
    color: ch.color
  }))
}

function growthTotal(block: GrowthBlock | undefined) {
  if (!block || block.missing) return null
  const deltas = CHANNELS
    .map(ch => block.channels[ch.key].delta)
    .filter((n): n is number => n != null)
  if (!deltas.length) return null
  return deltas.reduce((a, b) => a + b, 0)
}

function formatCount(n: number | null | undefined) {
  if (n == null) return '—'
  return n.toLocaleString('ru-RU')
}

function formatDelta(n: number | null | undefined) {
  if (n == null) return 'нет данных'
  const abs = Math.abs(n).toLocaleString('ru-RU')
  if (n > 0) return `+${abs}`
  if (n < 0) return `−${abs}`
  return '0'
}

function formatYmd(ymd: string | null | undefined) {
  if (!ymd) return ''
  const [y, m, d] = ymd.split('-')
  if (!y || !m || !d) return ymd
  return `${d}.${m}.${y}`
}

function growthNote(block: GrowthBlock | undefined) {
  if (!block) return ''
  if (block.missing) return 'нет данных: снимков за этот период ещё нет'
  const range = block.fromYmd && block.toYmd
    ? `${formatYmd(block.fromYmd)} → ${formatYmd(block.toYmd)}`
    : ''
  const notes: string[] = []
  if (block.fromYmd && block.fromYmd !== block.startYmd) {
    notes.push('снимка на 1-е нет')
  }
  if (block.periodEndYmd && block.toYmd && block.toYmd !== block.periodEndYmd && block.periodEndYmd !== stats.value?.today) {
    notes.push('нет снимка на последний день месяца')
  }
  return [range, ...notes].filter(Boolean).join(' · ')
}

function selectTab(next: TabKey) {
  tab.value = next
}

function onTabKey(event: KeyboardEvent) {
  const keys = TABS.map(item => item.key)
  const idx = keys.indexOf(tab.value)
  if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
    event.preventDefault()
    const dir = event.key === 'ArrowRight' ? 1 : -1
    const next = keys[(idx + dir + keys.length) % keys.length]
    tab.value = next
    const btn = tablist.value?.querySelector<HTMLButtonElement>(`#stats-tab-${next}`)
    btn?.focus()
  } else if (event.key === 'Home') {
    event.preventDefault()
    tab.value = keys[0]
    tablist.value?.querySelector<HTMLButtonElement>(`#stats-tab-${keys[0]}`)?.focus()
  } else if (event.key === 'End') {
    event.preventDefault()
    const last = keys[keys.length - 1]
    tab.value = last
    tablist.value?.querySelector<HTMLButtonElement>(`#stats-tab-${last}`)?.focus()
  }
}

async function load(fresh = false) {
  loading.value = true
  error.value = ''
  try {
    const res = await apiFetch(`/api/stats${fresh ? '?fresh=1' : ''}`)
    const data = await res.json().catch(() => ({})) as StatsPayload & { ok?: boolean, error?: string }
    if (!res.ok || !data.ok) {
      throw new Error(data.error || `HTTP ${res.status}`)
    }
    stats.value = data
  } catch (err) {
    error.value = err instanceof Error ? err.message : 'не удалось загрузить статистику'
  } finally {
    loading.value = false
  }
}

onMounted(() => {
  load().catch(() => {})
})
</script>

<template>
  <PageShell title="Статистика">
    <template #actions>
      <button
        type="button"
        class="btn btn-ghost btn-sm"
        :disabled="loading"
        @click="load(true)"
      >
        <RefreshCw
          class="size-3.5"
          :class="loading ? 'animate-spin' : ''"
        />
        Обновить
      </button>
    </template>

    <div class="desk-page-enter mx-auto flex w-full min-w-0 max-w-5xl flex-col gap-6 p-4 sm:p-6">
      <div
        ref="tablist"
        class="stats-tabs"
        role="tablist"
        aria-label="Разделы статистики"
        @keydown="onTabKey"
      >
        <button
          v-for="item in TABS"
          :id="`stats-tab-${item.key}`"
          :key="item.key"
          type="button"
          class="stats-tab"
          role="tab"
          :aria-selected="tab === item.key"
          :tabindex="tab === item.key ? 0 : -1"
          @click="selectTab(item.key)"
        >
          {{ item.label }}
        </button>
      </div>

      <p
        v-if="error"
        class="text-sm text-ember-400"
      >
        {{ error }}
      </p>
      <p
        v-else-if="loading && !stats"
        class="text-sm text-[var(--desk-muted)]"
      >
        Снимаю каналы…
      </p>

      <template v-if="stats">
      <section
        v-show="tab === 'total'"
        id="stats-panel-total"
        role="tabpanel"
        aria-labelledby="stats-tab-total"
        :hidden="tab !== 'total'"
      >
        <div class="desk-surface flex flex-col items-center gap-5 px-4 py-6 sm:px-6">
          <StatsDonut
            :slices="totalSlices"
            :center="liveTotal == null ? '—' : formatCount(liveTotal)"
            caption="сейчас"
          />
          <ul class="flex w-full max-w-sm flex-col gap-2">
            <li
              v-for="ch in CHANNELS"
              :key="ch.key"
              class="flex items-center gap-3 rounded-xl bg-[var(--desk-elevated)]/80 px-3.5 py-2.5 ring-1 ring-[var(--desk-line)]"
            >
              <span
                class="size-2.5 shrink-0 rounded-full"
                :style="{ background: ch.color }"
              />
              <span class="w-12 text-sm font-semibold">{{ ch.short }}</span>
              <span class="ms-auto text-sm tabular-nums">
                {{ formatCount(stats?.live[ch.key].count) }}
              </span>
              <span
                v-if="stats?.live[ch.key].error"
                class="max-w-[9rem] truncate text-[11px] text-[var(--desk-muted)]"
                :title="stats.live[ch.key].error || ''"
              >
                {{ stats.live[ch.key].error }}
              </span>
            </li>
          </ul>
        </div>
      </section>

      <section
        v-show="tab === 'growth'"
        id="stats-panel-growth"
        role="tabpanel"
        aria-labelledby="stats-tab-growth"
        :hidden="tab !== 'growth'"
      >
        <div class="grid gap-5 lg:grid-cols-2">
          <article
            v-for="(block, idx) in [stats?.growth.previous, stats?.growth.current]"
            :key="block?.startYmd || idx"
            class="desk-surface flex flex-col items-center gap-5 px-4 py-6 sm:px-6"
          >
            <h2 class="font-display text-base font-semibold">
              {{ block?.label || '—' }}
            </h2>
            <StatsDonut
              :slices="growthSlices(block)"
              :center="growthTotal(block) == null ? '—' : formatDelta(growthTotal(block))"
              caption="прирост"
            />
            <p class="text-center text-[11px] text-[var(--desk-muted)]">
              {{ growthNote(block) }}
            </p>
            <ul class="flex w-full max-w-sm flex-col gap-2">
              <li
                v-for="ch in CHANNELS"
                :key="ch.key"
                class="flex items-center gap-3 rounded-xl bg-[var(--desk-elevated)]/80 px-3.5 py-2.5 ring-1 ring-[var(--desk-line)]"
              >
                <span
                  class="size-2.5 shrink-0 rounded-full"
                  :style="{ background: ch.color }"
                />
                <span class="w-12 text-sm font-semibold">{{ ch.short }}</span>
                <span
                  class="ms-auto text-sm tabular-nums"
                  :class="(block?.channels[ch.key].delta || 0) < 0 ? 'text-ember-400' : ''"
                >
                  {{ formatDelta(block?.channels[ch.key].delta) }}
                </span>
              </li>
            </ul>
          </article>
        </div>
      </section>
      </template>
    </div>
  </PageShell>
</template>

<style scoped>
.stats-tabs {
  display: flex;
  overflow-x: auto;
  box-shadow: inset 0 -1px 0 var(--desk-line);
}

.stats-tab {
  position: relative;
  flex: none;
  padding: 0.85rem 1rem;
  color: var(--desk-muted);
  white-space: nowrap;
  background: transparent;
  border: 0;
  cursor: pointer;
  transition: color 140ms ease;
}

.stats-tab[aria-selected='true'] {
  color: var(--desk-ink);
}

.stats-tab::after {
  content: '';
  position: absolute;
  inset: auto 0 0;
  border-block-end: 2px solid var(--color-moss-500);
  transform: scaleX(0);
  transition: transform 140ms ease;
}

.stats-tab[aria-selected='true']::after {
  transform: scaleX(1);
}

.stats-tab:hover {
  color: var(--desk-ink);
}

.stats-tab:focus-visible {
  outline: 2px solid color-mix(in oklab, var(--color-moss-500) 55%, transparent);
  outline-offset: -2px;
}

@media (prefers-reduced-motion: reduce) {
  .stats-tab,
  .stats-tab::after {
    transition: none;
  }
}
</style>
