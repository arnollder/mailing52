<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { RefreshCw } from 'lucide-vue-next'
import PageShell from '@/components/PageShell.vue'
import { apiFetch } from '@/composables/useAuth'

type LogActor = {
  role: string
  orgId: string
  label: string
}

type LogItem = {
  id: string
  at: string
  ymd: string
  actor: LogActor
  action: string
  outcome: 'ok' | 'fail' | 'partial'
  message: string
  error: string | null
}

type ActorOption = {
  key: string
  label: string
  role: string
}

type AppliedFilters = {
  scope: 'all' | 'errors'
  who: string
  q: string
}

const loading = ref(false)
const error = ref('')
const items = ref<LogItem[]>([])
const actors = ref<ActorOption[]>([])
const scope = ref<'all' | 'errors'>('all')
const who = ref('')
const q = ref('')
const applied = ref<AppliedFilters>({ scope: 'all', who: '', q: '' })
let timer: ReturnType<typeof setInterval> | null = null
let loadSeq = 0

const emptyText = computed(() => {
  if (applied.value.scope === 'errors' || applied.value.who || applied.value.q) return 'По фильтру ничего нет'
  return 'Записей пока нет'
})

function formatWhen(iso: string) {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso
  return d.toLocaleString('ru-RU', {
    timeZone: 'Europe/Moscow',
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit'
  })
}

function outcomeLabel(outcome: LogItem['outcome']) {
  if (outcome === 'fail') return 'ошибка'
  if (outcome === 'partial') return 'частично'
  return 'ок'
}

async function load({ silent = false } = {}) {
  const seq = ++loadSeq
  if (!silent) loading.value = true
  error.value = ''
  try {
    const params = new URLSearchParams()
    if (applied.value.scope === 'errors') params.set('errors', '1')
    if (applied.value.who) params.set('who', applied.value.who)
    if (applied.value.q) params.set('q', applied.value.q)
    const res = await apiFetch(`/api/logs?${params.toString()}`)
    const data = await res.json().catch(() => ({})) as {
      ok?: boolean
      error?: string
      items?: LogItem[]
      actors?: ActorOption[]
    }
    if (seq !== loadSeq) return
    if (!res.ok || !data.ok) throw new Error(data.error || `HTTP ${res.status}`)
    items.value = data.items || []
    actors.value = data.actors || []
  } catch (err) {
    if (seq !== loadSeq) return
    error.value = err instanceof Error ? err.message : 'не удалось загрузить логи'
  } finally {
    if (seq === loadSeq) loading.value = false
  }
}

function onFilterSubmit() {
  applied.value = {
    scope: scope.value,
    who: who.value,
    q: q.value.trim()
  }
  load().catch(() => {})
}

onMounted(() => {
  load().catch(() => {})
  timer = setInterval(() => {
    if (document.visibilityState === 'visible') load({ silent: true }).catch(() => {})
  }, 20_000)
})

onUnmounted(() => {
  if (timer) clearInterval(timer)
})
</script>

<template>
  <PageShell title="Логи">
    <template #actions>
      <button
        type="button"
        class="btn btn-ghost btn-sm"
        :disabled="loading"
        @click="() => load()"
      >
        <RefreshCw
          class="size-3.5"
          :class="loading ? 'animate-spin' : ''"
        />
        Обновить
      </button>
    </template>

    <div class="desk-page-enter mx-auto flex w-full min-w-0 max-w-5xl flex-col gap-5 p-4 sm:p-6">
      <search>
        <form
          class="desk-surface-soft flex flex-col gap-3 rounded-2xl px-4 py-4 sm:px-5"
          @submit.prevent="onFilterSubmit"
        >
          <fieldset class="flex flex-wrap gap-3">
            <legend class="mb-1 text-xs font-medium text-[var(--desk-muted)]">
              Показать
            </legend>
            <label class="flex items-center gap-2 text-sm">
              <input
                id="logs-scope-all"
                v-model="scope"
                type="radio"
                name="logs-scope"
                value="all"
              >
              все
            </label>
            <label class="flex items-center gap-2 text-sm">
              <input
                id="logs-scope-errors"
                v-model="scope"
                type="radio"
                name="logs-scope"
                value="errors"
              >
              только ошибки
            </label>
          </fieldset>

          <div class="grid gap-3 sm:grid-cols-2">
            <label class="field">
              <span class="field-label">Кто</span>
              <select
                id="logs-who"
                v-model="who"
                class="input"
                name="who"
              >
                <button type="button">
                  <selectedcontent></selectedcontent>
                </button>
                <option value="">
                  все
                </option>
                <option
                  v-for="actor in actors"
                  :key="actor.key"
                  :value="actor.key"
                >
                  {{ actor.label }}
                </option>
              </select>
            </label>
            <label class="field">
              <span class="field-label">Поиск</span>
              <input
                id="logs-q"
                v-model="q"
                class="input"
                type="search"
                name="q"
                placeholder="действие, текст, ошибка"
              >
            </label>
          </div>

          <button
            type="submit"
            class="btn btn-primary btn-sm self-start"
            :disabled="loading"
          >
            Показать
          </button>
        </form>
      </search>

      <p
        v-if="error"
        class="text-sm text-ember-400"
        role="alert"
      >
        {{ error }}
      </p>
      <p
        v-if="loading && !items.length"
        class="text-sm text-[var(--desk-muted)]"
      >
        Читаю журнал…
      </p>
      <p
        v-else-if="!items.length && !error"
        class="text-sm text-[var(--desk-muted)]"
      >
        {{ emptyText }}
      </p>

      <ol
        v-if="items.length"
        class="flex flex-col gap-2"
      >
        <li
          v-for="item in items"
          :key="item.id"
          class="desk-surface rounded-2xl px-4 py-3"
        >
          <div class="flex flex-wrap items-baseline gap-x-2 gap-y-1">
            <time
              class="text-[11px] tabular-nums text-[var(--desk-muted)]"
              :datetime="item.at"
            >
              {{ formatWhen(item.at) }}
            </time>
            <span class="text-sm font-semibold">{{ item.actor?.label || '—' }}</span>
            <span class="text-[11px] text-[var(--desk-muted)]">{{ item.action }}</span>
            <span
              class="ms-auto text-[11px] font-semibold"
              :class="item.outcome === 'ok' ? 'text-moss-400' : 'text-ember-400'"
            >
              {{ outcomeLabel(item.outcome) }}
            </span>
          </div>
          <p class="mt-1.5 text-sm">
            {{ item.message }}
          </p>
          <p
            v-if="item.error"
            class="mt-1 text-xs text-ember-400"
          >
            {{ item.error }}
          </p>
        </li>
      </ol>
    </div>
  </PageShell>
</template>
