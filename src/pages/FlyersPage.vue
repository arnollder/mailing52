<script setup lang="ts">
import { computed, onMounted, onUnmounted, reactive, ref, watch } from 'vue'
import { ImagePlus, Pencil, Send, Trash2, Upload, X } from 'lucide-vue-next'
import PageShell from '@/components/PageShell.vue'
import { useToast } from '@/composables/useToast'
import { apiFetch, useAuth } from '@/composables/useAuth'
import { useAuthedBlobUrl } from '@/composables/useAuthedBlob'
import { moscowYmd } from '@/utils/moscow'
import { channelMeta, type Channel } from '@/data/mock'

type FlyerApi = {
  id: string
  title: string
  type?: string
  eventDate: string
  place?: string
  caption?: string
  channels: Channel[]
  status: 'pending' | 'approved' | 'rejected' | 'scheduled' | 'sent' | 'cancelled' | string
  orgId?: string
  orgLabel?: string
  hasImage?: boolean
  imageUrl?: string | null
  moderation?: {
    by?: string
    at?: string
    note?: string
    action?: string
  } | null
  sentWindows?: {
    d7?: string | { at?: string, dryRun?: boolean }
    d3?: string | { at?: string, dryRun?: boolean }
    d0?: string | { at?: string, dryRun?: boolean }
    manual?: Array<string | { at?: string, dryRun?: boolean }>
  }
  sendResults?: Partial<Record<'d7' | 'd3' | 'd0' | 'manual', Record<string, { ok?: boolean, dryRun?: boolean }>>>
  pendingManual?: Channel[]
}

const toast = useToast()
const { isOperator, isMember, me } = useAuth()
const createOpen = ref(false)
const editingId = ref<string | null>(null)
const editingHasImage = ref(false)
const detail = ref<FlyerApi | null>(null)
const rejectOpen = ref(false)
const rejectNote = ref('')
const moderating = ref(false)
const loading = ref(false)
const saving = ref(false)
const sendingId = ref<string | null>(null)
const files = ref<File | null>(null)
const fileInput = ref<HTMLInputElement | null>(null)
const flyers = ref<FlyerApi[]>([])
const dryRunEnv = ref(false)
const MAX_FILE_MB = 10

const form = reactive({
  title: '',
  eventDate: '',
  place: '',
  channels: ['telegram', 'max', 'whatsapp'] as Channel[],
  caption: ''
})

const allChannels: Channel[] = ['telegram', 'max', 'whatsapp']

const statusLabel: Record<string, string> = {
  pending: 'на модерации',
  approved: 'одобрен',
  rejected: 'отклонён',
  scheduled: 'в очереди',
  sent: 'отправлен',
  cancelled: 'отменён'
}

type FlyerStatusTone = 'ok' | 'wait' | 'queue' | 'bad' | 'muted'

function flyerStatusTone(status: string): FlyerStatusTone {
  if (status === 'sent' || status === 'approved') return 'ok'
  if (status === 'pending') return 'wait'
  if (status === 'scheduled') return 'queue'
  if (status === 'rejected' || status === 'cancelled') return 'bad'
  return 'muted'
}

/** Маркер статуса — заливка, не просто цвет текста */
const flyerStatusPillClass: Record<FlyerStatusTone, string> = {
  ok: 'bg-moss-500 text-white',
  wait: 'bg-amber-500 text-white',
  queue: 'bg-sky-600 text-white',
  bad: 'bg-red-600 text-white',
  muted: 'bg-[var(--desk-muted)] text-white'
}

const channelShort: Record<Channel, string> = {
  telegram: 'TG',
  max: 'MX',
  whatsapp: 'WA'
}

const editingFlyer = computed(() =>
  editingId.value ? flyers.value.find(f => f.id === editingId.value) || null : null
)
const detailImagePath = computed(() => detail.value?.imageUrl || null)
const detailImageSrc = useAuthedBlobUrl(detailImagePath)

function canMutateFlyer(f: FlyerApi) {
  if (isOperator.value) {
    return f.status === 'scheduled' || f.status === 'pending' || f.status === 'rejected'
  }
  return f.status === 'pending' || f.status === 'rejected'
}
const formTitle = computed(() => {
  if (!editingId.value) return 'Новый флаер'
  return editingFlyer.value?.status === 'rejected' ? 'Исправить флаер' : 'Редактировать флаер'
})
const saveLabel = computed(() => {
  if (saving.value) return 'Сохраняю…'
  if (!editingId.value) return isMember.value ? 'Отправить на модерацию' : 'В очередь'
  return editingFlyer.value?.status === 'rejected' ? 'На модерацию' : 'Сохранить'
})
const editingRejectNote = computed(() =>
  editingFlyer.value?.status === 'rejected' ? (editingFlyer.value.moderation?.note || '') : ''
)

const canSave = computed(() => {
  const channelsOk = isMember.value || form.channels.length > 0
  return Boolean(form.title.trim() && form.eventDate && channelsOk)
})

function pendingManualChannels(f: FlyerApi) {
  return Array.isArray(f.pendingManual) ? f.pendingManual : f.channels
}

function canForceSend(f: FlyerApi) {
  return isOperator.value
    && f.status === 'scheduled'
    && String(f.eventDate || '') >= moscowYmd()
    && pendingManualChannels(f).length > 0
}

function sendLabel(f: FlyerApi) {
  if (sendingId.value === f.id) return 'Отправка…'
  return pendingManualChannels(f).length < f.channels.length ? 'Дослать' : 'Отправить'
}

function flyerStatusText(f: FlyerApi) {
  if (f.status === 'scheduled' && String(f.eventDate || '') < moscowYmd()) return 'дата прошла'
  return statusLabel[f.status] || f.status
}

function flyerTone(f: FlyerApi): FlyerStatusTone {
  if (f.status === 'scheduled' && String(f.eventDate || '') < moscowYmd()) return 'muted'
  return flyerStatusTone(f.status)
}

function windowState(f: FlyerApi, key: 'd7' | 'd3' | 'd0') {
  const v = f.sentWindows?.[key]
  if (!v) return 'wait'
  if (typeof v === 'object' && v.dryRun) return 'dry'
  return 'sent'
}

function windowBadge(f: FlyerApi, key: 'd7' | 'd3' | 'd0') {
  const s = windowState(f, key)
  if (s === 'sent') return 'ушло'
  if (s === 'dry') return 'dry'
  return 'ждёт'
}

function windowsShort(f: FlyerApi) {
  const mark = (k: 'd7' | 'd3' | 'd0') => {
    const s = windowState(f, k)
    if (s === 'sent') return '✓'
    if (s === 'dry') return 'd'
    return '·'
  }
  return `7:${mark('d7')} 3:${mark('d3')} 0:${mark('d0')}`
}

function formatDate(ymd: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(ymd)) return ymd
  const [y, m, d] = ymd.split('-').map(Number)
  return new Intl.DateTimeFormat('ru-RU', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC'
  }).format(new Date(Date.UTC(y, m - 1, d)))
}

function onFile(e: Event) {
  const input = e.target as HTMLInputElement
  const f = input.files?.[0] ?? null
  if (f && f.size > MAX_FILE_MB * 1024 * 1024) {
    toast.add({
      title: 'Файл слишком большой',
      description: `Максимум ${MAX_FILE_MB} МБ (jpeg/png/webp/gif)`,
      tone: 'warning'
    })
    input.value = ''
    files.value = null
    return
  }
  files.value = f
}

function clearFile() {
  files.value = null
  if (fileInput.value) fileInput.value.value = ''
}

function toggleChannel(c: Channel) {
  const i = form.channels.indexOf(c)
  if (i >= 0) form.channels.splice(i, 1)
  else form.channels.push(c)
}

function defaultPlace() {
  const m = me.value
  if (!m) return ''
  if (m.orgType === 'group' || m.orgType === 'committee') return m.label
  return ''
}

function resetForm() {
  files.value = null
  editingId.value = null
  editingHasImage.value = false
  form.title = ''
  form.eventDate = ''
  form.place = ''
  form.caption = ''
  form.channels = ['telegram', 'max', 'whatsapp']
}

function openDetail(f: FlyerApi) {
  rejectOpen.value = false
  rejectNote.value = ''
  detail.value = f
}

function closeDetail() {
  detail.value = null
  rejectOpen.value = false
  rejectNote.value = ''
}

function startReject() {
  rejectOpen.value = true
  rejectNote.value = ''
}

function cancelReject() {
  rejectOpen.value = false
  rejectNote.value = ''
}

function closeEditor() {
  createOpen.value = false
  resetForm()
}

function openCreate() {
  resetForm()
  form.place = defaultPlace()
  detail.value = null
  createOpen.value = true
}

function openEdit(f: FlyerApi) {
  editingId.value = f.id
  editingHasImage.value = Boolean(f.hasImage || f.imageUrl)
  files.value = null
  form.title = f.title || ''
  form.eventDate = f.eventDate || ''
  form.place = f.place || ''
  form.caption = f.caption || ''
  form.channels = (f.channels?.length ? [...f.channels] : ['telegram', 'max', 'whatsapp']) as Channel[]
  detail.value = null
  createOpen.value = true
}

function onKeydown(e: KeyboardEvent) {
  if (e.key !== 'Escape') return
  if (detail.value && rejectOpen.value) {
    cancelReject()
    return
  }
  if (detail.value) {
    closeDetail()
    return
  }
  if (createOpen.value) closeEditor()
}

async function loadFlyers() {
  loading.value = true
  try {
    const res = await apiFetch('/api/flyers')
    const data = await res.json().catch(() => ({})) as {
      ok?: boolean
      flyers?: FlyerApi[]
      dryRunEnv?: boolean
      error?: string
    }
    if (!res.ok || !data.ok) {
      toast.add({ title: 'Не загрузились флаеры', description: data.error || `HTTP ${res.status}`, tone: 'error' })
      return
    }
    flyers.value = data.flyers || []
    dryRunEnv.value = Boolean(data.dryRunEnv)
    if (detail.value) {
      detail.value = flyers.value.find(f => f.id === detail.value?.id) || null
    }
  } catch (err) {
    toast.add({
      title: 'Сеть / API',
      description: err instanceof Error ? err.message : 'ошибка',
      tone: 'error'
    })
  } finally {
    loading.value = false
  }
}

async function publish() {
  if (!canSave.value) {
    toast.add({ title: 'Нужны название и дата', tone: 'warning' })
    return
  }
  saving.value = true
  try {
    const fd = new FormData()
    fd.append('title', form.title.trim())
    fd.append('eventDate', form.eventDate)
    fd.append('caption', form.caption.trim())
    fd.append('place', form.place.trim())
    fd.append('type', 'other')
    fd.append('channels', JSON.stringify(isMember.value ? allChannels : form.channels))
    if (files.value) fd.append('file', files.value)

    const isEdit = Boolean(editingId.value)
    const res = await apiFetch(isEdit ? `/api/flyers/${editingId.value}` : '/api/flyers', {
      method: isEdit ? 'PUT' : 'POST',
      body: fd
    })
    const data = await res.json().catch(() => ({})) as { ok?: boolean, flyer?: FlyerApi, error?: string }
    if (!res.ok || !data.ok) {
      const desc = res.status === 413
        ? `Файл слишком большой (лимит ${MAX_FILE_MB} МБ). Сожми картинку или возьми jpeg/webp.`
        : (data.error || `HTTP ${res.status}`)
      toast.add({ title: 'Не сохранилось', description: desc, tone: 'error' })
      return
    }
    const backToModeration = isEdit && data.flyer?.status === 'pending'
    toast.add({
      title: backToModeration
        ? 'Снова на модерацию'
        : isEdit
          ? 'Флаер обновлён'
          : (data.flyer?.status === 'pending' ? 'Отправлено на модерацию' : 'Флаер в очереди'),
      description: data.flyer?.title,
      tone: 'success'
    })
    closeEditor()
    await loadFlyers()
  } catch (err) {
    toast.add({
      title: 'Сеть / API',
      description: err instanceof Error ? err.message : 'ошибка',
      tone: 'error'
    })
  } finally {
    saving.value = false
  }
}

async function sendNow(f: FlyerApi) {
  if (!canForceSend(f)) return
  sendingId.value = f.id
  try {
    const res = await apiFetch(`/api/flyers/${f.id}/send`, { method: 'POST' })
    const data = await res.json().catch(() => ({})) as {
      ok?: boolean
      allOk?: boolean
      dryRun?: boolean
      error?: string
      results?: Record<string, { ok?: boolean, error?: string }>
    }
    const parts = Object.entries(data.results || {})
      .map(([k, v]) => `${channelMeta[k as Channel]?.label || k}: ${v.ok ? 'ok' : (v.error || 'fail')}`)
    if (!res.ok || !data.ok) {
      toast.add({
        title: 'Не ушло',
        description: parts.join(' · ') || data.error || `HTTP ${res.status}`,
        tone: 'error'
      })
    } else {
      toast.add({
        title: data.dryRun
          ? (data.allOk ? 'Dry-run ok' : 'Dry-run частично')
          : (data.allOk ? 'Флаер ушёл' : 'Ушло частично'),
        description: parts.join(' · '),
        tone: data.allOk ? 'success' : 'warning'
      })
    }
    await loadFlyers()
  } catch (err) {
    toast.add({
      title: 'Сеть / API',
      description: err instanceof Error ? err.message : 'ошибка',
      tone: 'error'
    })
  } finally {
    sendingId.value = null
  }
}

async function moderate(f: FlyerApi, action: 'approve' | 'reject') {
  const note = action === 'reject' ? rejectNote.value.trim() : ''
  if (action === 'reject' && !note) {
    toast.add({ title: 'Причина', description: 'Напиши, почему отклоняешь', tone: 'warning' })
    return
  }
  moderating.value = true
  try {
    const res = await apiFetch(`/api/flyers/${f.id}/${action}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(action === 'reject' ? { note } : {})
    })
    const data = await res.json().catch(() => ({})) as { ok?: boolean, error?: string, flyer?: FlyerApi }
    if (!res.ok || !data.ok) {
      toast.add({ title: 'Модерация не прошла', description: data.error || `HTTP ${res.status}`, tone: 'error' })
      return
    }
    toast.add({
      title: action === 'approve' ? 'Одобрено' : 'Отклонено',
      description: action === 'reject' ? note : f.title,
      tone: action === 'approve' ? 'success' : 'neutral'
    })
    rejectOpen.value = false
    rejectNote.value = ''
    await loadFlyers()
  } catch (err) {
    toast.add({
      title: 'Сеть / API',
      description: err instanceof Error ? err.message : 'ошибка',
      tone: 'error'
    })
  } finally {
    moderating.value = false
  }
}

async function cancel(f: FlyerApi) {
  if (!window.confirm(`Отменить флаер «${f.title}»?`)) return
  try {
    const res = await apiFetch(`/api/flyers/${f.id}`, { method: 'DELETE' })
    const data = await res.json().catch(() => ({})) as { ok?: boolean, error?: string }
    if (!res.ok || !data.ok) {
      toast.add({ title: 'Не отменилось', description: data.error || `HTTP ${res.status}`, tone: 'error' })
      return
    }
    toast.add({ title: 'Отменён', description: f.title, tone: 'neutral' })
    await loadFlyers()
  } catch (err) {
    toast.add({
      title: 'Сеть / API',
      description: err instanceof Error ? err.message : 'ошибка',
      tone: 'error'
    })
  }
}

watch(createOpen, (v) => {
  if (v) detail.value = null
  else if (!saving.value) resetForm()
})

onMounted(() => {
  loadFlyers()
  window.addEventListener('keydown', onKeydown)
})
onUnmounted(() => {
  window.removeEventListener('keydown', onKeydown)
})
</script>

<template>
  <PageShell title="Рассылка">
    <template #actions>
      <button
        type="button"
        class="btn btn-ghost btn-sm"
        :disabled="loading"
        @click="loadFlyers"
      >
        Обновить
      </button>
    </template>

    <div class="desk-page-enter mx-auto flex w-full max-w-5xl flex-col gap-5 p-4 sm:p-6">
      <p
        v-if="dryRunEnv"
        class="rounded-xl bg-warning/15 px-3 py-2 text-xs font-medium text-warning ring-1 ring-warning/40"
      >
        FLYER_DRY_RUN — в чаты не уходит
      </p>

      <div class="flex flex-wrap items-center gap-3">
        <button
          type="button"
          class="btn btn-primary gap-1.5"
          @click="openCreate"
        >
          <Upload class="size-4" />
          Загрузить
        </button>
        <p
          v-if="!loading && !flyers.length"
          class="text-sm text-[var(--desk-muted)]"
        >
          Пока пусто.
        </p>
        <p
          v-else-if="loading && !flyers.length"
          class="text-sm text-[var(--desk-muted)]"
        >
          Загружаю…
        </p>
      </div>

      <div
        v-if="flyers.length"
        class="desk-surface overflow-hidden rounded-2xl"
      >
        <div class="hidden border-b border-[var(--desk-line)] px-4 py-2 text-[11px] uppercase tracking-[0.12em] text-[var(--desk-muted)] sm:grid sm:grid-cols-[7rem_1fr_7rem_7rem_4.5rem] sm:gap-3">
          <span>Дата</span>
          <span>Название</span>
          <span>Статус</span>
          <span>Окна</span>
          <span>Каналы</span>
        </div>
        <ul class="divide-y divide-[var(--desk-line)]">
          <li
            v-for="flyer in flyers"
            :key="flyer.id"
          >
            <button
              type="button"
              class="flyer-row w-full px-4 py-3 text-left transition-colors hover:bg-[var(--desk-hover)]"
              @click="openDetail(flyer)"
            >
              <div class="grid gap-1 sm:grid-cols-[7rem_1fr_7rem_7rem_4.5rem] sm:items-center sm:gap-3">
                <span class="text-sm font-medium tabular-nums">
                  {{ formatDate(flyer.eventDate) }}
                </span>
                <span class="min-w-0">
                  <span class="block truncate text-sm font-semibold">
                    {{ flyer.title }}
                  </span>
                  <span
                    v-if="isOperator && flyer.orgLabel"
                    class="mt-0.5 block truncate text-xs text-[var(--desk-muted)]"
                  >
                    {{ flyer.orgLabel }}
                  </span>
                  <span
                    v-if="flyer.place"
                    class="mt-0.5 block truncate text-xs text-[var(--desk-muted)] sm:hidden"
                  >
                    {{ flyer.place }}
                  </span>
                </span>
                <span class="min-w-0">
                  <span
                    class="inline-flex max-w-full rounded-md px-2 py-0.5 text-[11px] font-bold uppercase tracking-wide"
                    :class="flyerStatusPillClass[flyerTone(flyer)]"
                  >
                    {{ flyerStatusText(flyer) }}
                  </span>
                  <span
                    v-if="flyer.status === 'rejected' && flyer.moderation?.note"
                    class="mt-0.5 block truncate text-[11px] text-red-600/80 dark:text-red-300/80"
                  >
                    {{ flyer.moderation.note }}
                  </span>
                </span>
                <span class="font-mono text-[11px] text-[var(--desk-muted)]">
                  {{ windowsShort(flyer) }}
                </span>
                <span class="text-[11px] font-medium text-[var(--desk-muted)]">
                  {{ flyer.channels.map(c => channelShort[c] || c).join(' ') }}
                </span>
              </div>
            </button>
          </li>
        </ul>
      </div>
    </div>

    <!-- Детали -->
    <div
      v-if="detail"
      class="desk-overlay fixed inset-0 z-50 flex items-end justify-center sm:items-center sm:p-6"
      @click.self="closeDetail"
    >
      <aside class="flex max-h-[92vh] w-full max-w-lg flex-col overflow-hidden rounded-t-2xl border border-[var(--desk-line)] bg-[var(--desk-surface)] sm:rounded-2xl">
        <div class="flex items-center justify-between border-b border-[var(--desk-line)] px-4 py-3.5">
          <h3 class="font-display font-semibold">
            {{ detail.title }}
          </h3>
          <button
            type="button"
            class="btn btn-ghost btn-sm"
            @click="closeDetail"
          >
            <X class="size-4" />
          </button>
        </div>

        <div class="flex-1 overflow-auto">
          <div class="flyer-preview relative h-[min(50vh,28rem)] w-full overflow-hidden bg-[var(--desk-elevated)]">
            <img
              v-if="detailImageSrc"
              :src="detailImageSrc"
              :alt="detail.title"
              class="absolute top-1/2 left-1/2 max-h-full max-w-full -translate-x-1/2 -translate-y-1/2 object-contain object-center"
            >
            <div
              v-else
              class="absolute inset-0 grid place-items-center p-6 text-center text-sm text-[var(--desk-muted)]"
            >
              Без картинки · только текст
            </div>
          </div>

          <div class="flex flex-col gap-2 p-4">
            <span
              class="inline-flex w-fit rounded-md px-2.5 py-1 text-xs font-bold uppercase tracking-wide"
              :class="flyerStatusPillClass[flyerTone(detail)]"
            >
              {{ flyerStatusText(detail) }}
            </span>
            <p class="text-sm text-[var(--desk-muted)]">
              {{ formatDate(detail.eventDate) }}
              <span v-if="detail.place"> · {{ detail.place }}</span>
            </p>
            <p
              v-if="detail.caption"
              class="whitespace-pre-wrap text-sm leading-relaxed"
            >
              {{ detail.caption }}
            </p>
            <div
              v-if="detail.status === 'rejected' && detail.moderation?.note"
              class="rounded-xl border border-red-500/30 bg-red-500/10 px-3 py-2.5"
            >
              <p class="text-[11px] font-semibold uppercase tracking-[0.1em] text-red-600 dark:text-red-300">
                Причина отклонения
              </p>
              <p class="mt-1 whitespace-pre-wrap text-sm leading-relaxed text-[var(--desk-ink)]">
                {{ detail.moderation.note }}
              </p>
              <p
                v-if="detail.moderation.by"
                class="mt-1.5 text-[11px] text-[var(--desk-muted)]"
              >
                {{ detail.moderation.by }}
              </p>
            </div>
            <p class="text-[11px] text-[var(--desk-muted)]">
              D−7: {{ windowBadge(detail, 'd7') }} ·
              D−3: {{ windowBadge(detail, 'd3') }} ·
              D−0: {{ windowBadge(detail, 'd0') }}
            </p>
            <div class="flex flex-wrap gap-1 pt-1">
              <span
                v-for="c in detail.channels"
                :key="c"
                class="badge"
              >
                {{ channelMeta[c]?.label || c }}
              </span>
            </div>
          </div>
        </div>

        <div
          v-if="isOperator && detail.status === 'pending' && rejectOpen"
          class="border-t border-[var(--desk-line)] p-4"
        >
          <label class="mb-1.5 block text-[11px] font-semibold uppercase tracking-[0.1em] text-[var(--desk-muted)]">
            Причина отклонения
          </label>
          <textarea
            v-model="rejectNote"
            rows="3"
            class="textarea mb-3 resize-none"
            placeholder="Что исправить группе…"
            :disabled="moderating"
          />
          <div class="flex flex-wrap justify-end gap-2">
            <button
              type="button"
              class="btn btn-ghost btn-sm"
              :disabled="moderating"
              @click="cancelReject"
            >
              Назад
            </button>
            <button
              type="button"
              class="btn btn-danger btn-sm"
              :disabled="moderating || !rejectNote.trim()"
              @click="moderate(detail, 'reject')"
            >
              {{ moderating ? '…' : 'Отклонить' }}
            </button>
          </div>
        </div>
        <div
          v-else
          class="flex flex-wrap justify-end gap-2 border-t border-[var(--desk-line)] p-4"
        >
          <button
            v-if="canMutateFlyer(detail)"
            type="button"
            class="btn btn-ghost btn-sm"
            @click="cancel(detail)"
          >
            <Trash2 class="size-3.5" />
            Отменить
          </button>
          <button
            v-if="canMutateFlyer(detail)"
            type="button"
            class="btn btn-outline btn-sm"
            @click="openEdit(detail)"
          >
            <Pencil class="size-3.5" />
            {{ detail.status === 'rejected' ? 'Исправить' : 'Редактировать' }}
          </button>
          <template v-if="isOperator && detail.status === 'pending'">
            <button
              type="button"
              class="btn btn-ghost btn-sm"
              :disabled="moderating"
              @click="startReject"
            >
              Отклонить
            </button>
            <button
              type="button"
              class="btn btn-primary btn-sm"
              :disabled="moderating"
              @click="moderate(detail, 'approve')"
            >
              Одобрить
            </button>
          </template>
          <button
            v-if="canForceSend(detail)"
            type="button"
            class="btn btn-primary btn-sm gap-1.5"
            :disabled="sendingId === detail.id"
            @click="sendNow(detail)"
          >
            <Send class="size-3.5 shrink-0" />
            <span>{{ sendLabel(detail) }}</span>
          </button>
        </div>
      </aside>
    </div>

    <!-- Новый / редактирование -->
    <div
      v-if="createOpen"
      class="desk-overlay fixed inset-0 z-50 flex justify-end"
      @click.self="closeEditor"
    >
      <aside class="flex h-full w-full min-w-0 max-w-md flex-col overflow-x-hidden border-l border-[var(--desk-line)] bg-[var(--desk-surface)]">
        <div class="flex items-center justify-between border-b border-[var(--desk-line)] px-4 py-3.5">
          <h3 class="font-display font-semibold">
            {{ formTitle }}
          </h3>
          <button
            type="button"
            class="btn btn-ghost btn-sm"
            @click="closeEditor"
          >
            <X class="size-4" />
          </button>
        </div>

        <div class="flex min-w-0 flex-1 flex-col gap-4 overflow-x-hidden overflow-y-auto p-4">
          <div
            v-if="editingRejectNote"
            class="rounded-xl border border-red-500/30 bg-red-500/10 px-3 py-2.5"
          >
            <p class="text-[11px] font-semibold uppercase tracking-[0.1em] text-red-600 dark:text-red-300">
              Почему отклонили
            </p>
            <p class="mt-1 whitespace-pre-wrap text-sm leading-relaxed">
              {{ editingRejectNote }}
            </p>
          </div>
          <div class="field">
            <span class="field-label">{{ editingId ? 'Новый файл (необязательно)' : 'Картинка (необязательно)' }}</span>
            <input
              ref="fileInput"
              type="file"
              accept="image/jpeg,image/png,image/webp,image/gif,.jpg,.jpeg,.png,.webp,.gif"
              class="hidden"
              @change="onFile"
            >
            <div class="flex flex-wrap items-center gap-2">
              <button
                type="button"
                class="btn btn-outline btn-sm"
                @click="fileInput?.click()"
              >
                <ImagePlus class="size-3.5" />
                Выбрать файл
              </button>
              <button
                v-if="files"
                type="button"
                class="btn btn-ghost btn-sm"
                @click="clearFile"
              >
                Сбросить
              </button>
            </div>
            <p class="mt-1.5 text-xs text-[var(--desk-muted)]">
              <template v-if="files">{{ files.name }} · {{ (files.size / 1024 / 1024).toFixed(1) }} МБ</template>
              <template v-else-if="editingId && editingHasImage">картинка уже есть</template>
              <template v-else>до {{ MAX_FILE_MB }} МБ</template>
            </p>
          </div>

          <label class="field">
            <span class="field-label">Название *</span>
            <input
              v-model="form.title"
              class="input"
              placeholder="Семинар / юбилей / рабочка"
            >
          </label>

          <label class="field min-w-0">
            <span class="field-label">Дата мероприятия *</span>
            <input
              v-model="form.eventDate"
              class="input max-w-full"
              type="date"
            >
          </label>
          <label class="field min-w-0">
            <span class="field-label">Место</span>
            <input
              v-model="form.place"
              class="input max-w-full"
              placeholder="группа «Антей»"
            >
          </label>

          <label class="field">
            <span class="field-label">Текст (если есть)</span>
            <textarea
              v-model="form.caption"
              class="textarea"
              rows="3"
              placeholder="Подпись к флаеру / анонс без картинки"
            />
          </label>

          <div
            v-if="isOperator"
            class="field"
          >
            <span class="field-label">Каналы *</span>
            <div class="flex flex-col gap-2">
              <label
                v-for="c in allChannels"
                :key="c"
                class="inline-flex cursor-pointer items-center gap-2 text-sm"
              >
                <input
                  type="checkbox"
                  class="accent-moss-500"
                  :checked="form.channels.includes(c)"
                  @change="toggleChannel(c)"
                >
                {{ channelMeta[c].label }}
              </label>
            </div>
          </div>
        </div>

        <div class="flex flex-wrap justify-end gap-2 border-t border-[var(--desk-line)] p-4">
          <button
            type="button"
            class="btn btn-outline"
            @click="closeEditor"
          >
            Отмена
          </button>
          <button
            type="button"
            class="btn btn-primary"
            :disabled="saving || !canSave"
            @click="publish"
          >
            <Upload
              v-if="!editingId"
              class="size-4"
            />
            <Pencil
              v-else
              class="size-4"
            />
            {{ saveLabel }}
          </button>
        </div>
      </aside>
    </div>
  </PageShell>
</template>
