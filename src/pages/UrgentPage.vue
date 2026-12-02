<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { Megaphone } from 'lucide-vue-next'
import PageShell from '@/components/PageShell.vue'
import { statusLabel, useChannels, type ChannelId } from '@/composables/useChannels'
import { useToast } from '@/composables/useToast'
import { apiFetch, useAuth } from '@/composables/useAuth'
import { channelMeta, type Channel } from '@/data/mock'

type UrgentItem = {
  id: string
  text: string
  channels: Channel[]
  status: string
  orgId?: string
  orgLabel?: string
  createdAt?: string
}

const toast = useToast()
const { isOperator } = useAuth()
const { channels: liveChannels } = useChannels()

const text = ref('')
const sending = ref(false)
const loading = ref(false)
const channels = ref<Channel[]>(['telegram', 'max', 'whatsapp'])
const confirmOpen = ref(false)
const items = ref<UrgentItem[]>([])

const channelOptions = computed(() => {
  const ids: ChannelId[] = ['telegram', 'max', 'whatsapp']
  return ids.map((id) => {
    const live = liveChannels.value.find(c => c.id === id)
    const status = live ? statusLabel(live.status) : (isOperator.value ? '…' : 'канал рассылки')
    const extra = id === 'whatsapp'
      ? (live?.title || 'WhatsApp')
      : (live?.link?.replace(/^https?:\/\//, '') || channelMeta[id].label)
    return {
      label: channelMeta[id].label,
      value: id as Channel,
      description: `${extra} · ${status}`
    }
  })
})

const charCount = computed(() => text.value.length)
const canSend = computed(() => text.value.trim().length >= 5 && channels.value.length > 0)
const statusRu: Record<string, string> = {
  pending: 'на модерации',
  approved: 'одобрено',
  rejected: 'отклонено',
  sent: 'отправлено'
}

function toggleChannel(c: Channel) {
  const i = channels.value.indexOf(c)
  if (i >= 0) channels.value.splice(i, 1)
  else channels.value.push(c)
}

async function loadItems() {
  loading.value = true
  try {
    const res = await apiFetch('/api/urgent')
    const data = await res.json().catch(() => ({})) as { ok?: boolean, items?: UrgentItem[], error?: string }
    if (!res.ok || !data.ok) {
      toast.add({ title: 'Не загрузилась история', description: data.error || `HTTP ${res.status}`, tone: 'error' })
      return
    }
    items.value = data.items || []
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

async function sendNow() {
  if (!canSend.value) return
  sending.value = true
  confirmOpen.value = false
  try {
    const res = await apiFetch('/api/urgent', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        text: text.value.trim(),
        channels: channels.value,
        propose: !isOperator.value,
        sendNow: isOperator.value
      })
    })
    const data = await res.json().catch(() => ({})) as {
      ok?: boolean
      allOk?: boolean
      pending?: boolean
      error?: string
      results?: Record<string, { ok?: boolean, error?: string }>
    }

    if (data.pending) {
      toast.add({ title: 'На модерации', description: 'Служака Digital получит уведомление', tone: 'success' })
      text.value = ''
      await loadItems()
      return
    }

    if (!res.ok || !data.ok) {
      const parts = Object.entries(data.results || {})
        .map(([k, v]) => `${channelMeta[k as Channel]?.label || k}: ${v.ok ? 'ok' : (v.error || 'fail')}`)
      toast.add({
        title: 'Не ушло',
        description: parts.join(' · ') || data.error || `HTTP ${res.status}`,
        tone: 'error'
      })
      await loadItems()
      return
    }

    toast.add({
      title: data.allOk ? 'Срочное ушло' : 'Ушло частично',
      tone: data.allOk ? 'success' : 'warning'
    })
    text.value = ''
    await loadItems()
  } catch (err) {
    toast.add({
      title: 'Сеть / API',
      description: err instanceof Error ? err.message : 'ошибка запроса',
      tone: 'error'
    })
  } finally {
    sending.value = false
  }
}

async function moderate(item: UrgentItem, action: 'approve' | 'reject') {
  try {
    const res = await apiFetch(`/api/urgent/${item.id}/${action}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({})
    })
    const data = await res.json().catch(() => ({})) as { ok?: boolean, error?: string }
    if (!res.ok || !data.ok) {
      toast.add({ title: 'Модерация не прошла', description: data.error || `HTTP ${res.status}`, tone: 'error' })
      return
    }
    toast.add({
      title: action === 'approve' ? 'Одобрено и отправлено' : 'Отклонено',
      tone: action === 'approve' ? 'success' : 'neutral'
    })
    await loadItems()
  } catch (err) {
    toast.add({
      title: 'Сеть / API',
      description: err instanceof Error ? err.message : 'ошибка',
      tone: 'error'
    })
  }
}

onMounted(loadItems)
</script>

<template>
  <PageShell title="Срочное">
    <div class="desk-page-enter mx-auto grid max-w-5xl gap-5 p-4 sm:p-6 lg:grid-cols-[1.15fr_0.85fr]">
      <section class="rounded-2xl border border-ember-500/25 bg-ember-500/10 p-5 sm:p-6">
        <div class="mb-1 flex items-center gap-2">
          <Megaphone class="size-4 text-ember-400" />
          <h2 class="font-display font-semibold">
            {{ isOperator ? 'Мгновенная рассылка' : 'Предложить срочное' }}
          </h2>
        </div>
        <p class="mb-4 text-sm leading-relaxed text-[var(--desk-muted)]">
          <template v-if="isOperator">
            Текст сразу в общие чаты. Либо предложи без отправки — галку «только предложение» не нужно, по умолчанию шлёшь.
          </template>
          <template v-else>
            Уйдёт на модерацию Digital. В чаты — только после одобрения.
          </template>
        </p>

        <label class="field mb-4">
          <span class="field-label">Текст *</span>
          <textarea
            v-model="text"
            class="textarea"
            rows="6"
            placeholder="Собрание группы «Антей» сегодня перенесено на 20:00…"
          />
          <span class="text-xs text-[var(--desk-muted)]">{{ charCount }} символов</span>
        </label>

        <div class="field mb-5">
          <span class="field-label">Куда</span>
          <div class="flex flex-col gap-2">
            <label
              v-for="opt in channelOptions"
              :key="opt.value"
              class="flex cursor-pointer items-start gap-3 rounded-xl px-3 py-2.5 ring-1 ring-[var(--desk-line)]"
              :class="channels.includes(opt.value) ? 'bg-moss-500/10' : ''"
            >
              <input
                type="checkbox"
                class="mt-1 accent-moss-500"
                :checked="channels.includes(opt.value)"
                @change="toggleChannel(opt.value)"
              >
              <span>
                <span class="block text-sm font-medium">{{ opt.label }}</span>
                <span class="block text-xs text-[var(--desk-muted)]">{{ opt.description }}</span>
              </span>
            </label>
          </div>
        </div>

        <div class="flex flex-wrap items-center gap-3">
          <button
            type="button"
            class="btn btn-danger"
            :disabled="!canSend || sending"
            @click="isOperator ? (confirmOpen = true) : sendNow()"
          >
            <Megaphone class="size-4" />
            {{ sending ? '…' : (isOperator ? 'Отправить сейчас' : 'На модерацию') }}
          </button>
        </div>
      </section>

      <section>
        <div class="mb-3 flex items-center justify-between gap-2">
          <h2 class="font-display font-semibold">
            {{ isOperator ? 'Очередь и история' : 'Мои предложения' }}
          </h2>
          <button
            type="button"
            class="btn btn-ghost btn-sm"
            :disabled="loading"
            @click="loadItems"
          >
            Обновить
          </button>
        </div>
        <p
          v-if="!items.length"
          class="text-sm text-[var(--desk-muted)]"
        >
          Пока пусто.
        </p>
        <ul class="flex flex-col gap-2.5">
          <li
            v-for="msg in items"
            :key="msg.id"
            class="desk-surface rounded-2xl px-4 py-3.5"
          >
            <div class="mb-1.5 flex flex-wrap items-center gap-2">
              <span class="text-[11px] font-semibold uppercase tracking-wide text-moss-400">
                {{ statusRu[msg.status] || msg.status }}
              </span>
              <span
                v-if="msg.orgLabel"
                class="text-[11px] text-[var(--desk-muted)]"
              >{{ msg.orgLabel }}</span>
              <span class="ms-auto text-[11px] text-[var(--desk-muted)]">
                {{ msg.createdAt ? new Date(msg.createdAt).toLocaleString('ru-RU') : '' }}
              </span>
            </div>
            <p class="mb-2 whitespace-pre-wrap text-sm leading-snug">
              {{ msg.text }}
            </p>
            <div class="flex flex-wrap items-center justify-between gap-2">
              <div class="flex flex-wrap gap-1">
                <span
                  v-for="c in msg.channels"
                  :key="c"
                  class="badge"
                >
                  {{ channelMeta[c]?.label || c }}
                </span>
              </div>
              <div
                v-if="isOperator && msg.status === 'pending'"
                class="flex gap-1"
              >
                <button
                  type="button"
                  class="btn btn-ghost btn-sm"
                  @click="moderate(msg, 'reject')"
                >
                  Отклонить
                </button>
                <button
                  type="button"
                  class="btn btn-primary btn-sm"
                  @click="moderate(msg, 'approve')"
                >
                  Одобрить
                </button>
              </div>
            </div>
          </li>
        </ul>
      </section>
    </div>

    <div
      v-if="confirmOpen"
      class="desk-overlay fixed inset-0 z-50 grid place-items-center p-4"
      @click.self="confirmOpen = false"
    >
      <div class="desk-surface w-full max-w-md rounded-2xl p-5">
        <h3 class="font-display mb-3 font-semibold">
          Точно отправить?
        </h3>
        <p class="mb-3 text-sm text-[var(--desk-muted)]">
          Уйдёт в {{ channels.length }} чат(а) рассылки местности.
        </p>
        <blockquote class="rounded-xl border border-[var(--desk-line)] bg-[var(--desk-elevated)] px-3 py-2.5 text-sm">
          {{ text }}
        </blockquote>
        <div class="mt-5 flex justify-end gap-2">
          <button
            type="button"
            class="btn btn-ghost"
            @click="confirmOpen = false"
          >
            Назад
          </button>
          <button
            type="button"
            class="btn btn-danger"
            :disabled="sending"
            @click="sendNow"
          >
            <Megaphone class="size-4" />
            Да, отправить
          </button>
        </div>
      </div>
    </div>
  </PageShell>
</template>
