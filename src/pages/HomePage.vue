<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { apiFetch, useAuth } from '@/composables/useAuth'
import { CalendarDays, Megaphone, Radio, Upload } from 'lucide-vue-next'
import PageShell from '@/components/PageShell.vue'
import { statusClass, statusLabel, useChannels } from '@/composables/useChannels'
import { flyerCountLabel, moscowYmd } from '@/utils/moscow'
import { channelMeta, type Channel } from '@/data/mock'

type FlyerBrief = {
  id: string
  title: string
  eventDate: string
  place?: string
  status: string
}

type UrgentBrief = {
  id: string
  text: string
  channels: Channel[]
  status: string
  createdAt?: string
}

const flyerStatusLabel: Record<string, string> = {
  pending: 'на модерации',
  scheduled: 'в очереди'
}

const liveFlyers = ref<FlyerBrief[]>([])
const lastUrgent = ref<UrgentBrief | null>(null)
const { isOperator } = useAuth()

const upcoming = computed(() => {
  const today = moscowYmd()
  return liveFlyers.value
    .filter(f => (f.status === 'pending' || f.status === 'scheduled') && f.eventDate >= today)
    .slice()
    .sort((a, b) => a.eventDate.localeCompare(b.eventDate))
    .slice(0, 5)
    .map(f => ({
      id: f.id,
      title: f.title,
      when: f.eventDate,
      place: f.place || '—',
      status: f.status
    }))
})

const flyerInWork = computed(() => {
  const today = moscowYmd()
  return liveFlyers.value.filter(f =>
    (f.status === 'pending' || f.status === 'scheduled') && f.eventDate >= today
  ).length
})
const { channels, onlineCount, error: channelsError, refresh: refreshChannels } = useChannels()
const channelTotal = computed(() => channels.value.length || 3)

function formatWhen(iso?: string) {
  if (!iso) return ''
  try {
    return new Date(iso).toLocaleString('ru-RU', {
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit'
    })
  } catch {
    return iso
  }
}

onMounted(async () => {
  try {
    const [flyersRes, urgentRes] = await Promise.all([
      apiFetch('/api/flyers'),
      apiFetch('/api/urgent')
    ])
    const flyersData = await flyersRes.json().catch(() => ({})) as { ok?: boolean, flyers?: FlyerBrief[] }
    if (flyersRes.ok && flyersData.ok) liveFlyers.value = flyersData.flyers || []

    const urgentData = await urgentRes.json().catch(() => ({})) as { ok?: boolean, items?: UrgentBrief[] }
    if (urgentRes.ok && urgentData.ok) {
      lastUrgent.value = (urgentData.items || []).find(i => i.status === 'sent') || null
    }
  } catch { /* ignore */ }
})
</script>

<template>
  <PageShell title="Обзор">
    <template #actions>
      <div class="hidden items-center gap-3 text-xs text-[var(--desk-muted)] sm:flex">
        <span class="inline-flex items-center gap-1.5">
          <span class="size-1.5 rounded-full bg-moss-500 channel-dot-online" />
          {{ onlineCount }}/{{ channelTotal }}
        </span>
        <span>·</span>
        <span>{{ flyerCountLabel(flyerInWork) }}</span>
      </div>
      <RouterLink
        to="/urgent"
        class="btn btn-danger btn-sm gap-1.5"
        title="Срочное"
      >
        <Megaphone class="size-3.5" />
        <span class="hidden sm:inline">Срочное</span>
      </RouterLink>
    </template>

    <div class="desk-page-enter mx-auto flex max-w-5xl flex-col gap-6 p-4 sm:p-6">
      <header class="desk-surface-soft px-5 py-6 sm:px-7 sm:py-7">
        <p class="mb-2 text-[11px] uppercase tracking-[0.18em] text-moss-400">
          Комитет Digital · М52
        </p>
        <h2 class="font-display text-2xl font-semibold tracking-tight sm:text-3xl">
          Рассылка
        </h2>
        <div class="mt-5 flex flex-wrap gap-2">
          <RouterLink
            v-if="isOperator"
            to="/schedule"
            class="btn btn-primary"
          >
            <CalendarDays class="size-4" />
            Дайджест расписания
          </RouterLink>
          <RouterLink
            to="/flyers"
            class="btn btn-outline"
          >
            <Upload class="size-4" />
            Загрузить флаер
          </RouterLink>
          <RouterLink
            v-if="isOperator"
            to="/channels"
            class="btn btn-ghost"
          >
            <Radio class="size-4" />
            Каналы
          </RouterLink>
        </div>
      </header>

      <div class="grid gap-5 lg:grid-cols-2">
        <section class="desk-surface p-4 sm:p-5">
          <div class="mb-3 flex items-baseline justify-between">
            <h3 class="font-display text-base font-semibold">
              Ближайшие события
            </h3>
            <RouterLink
              to="/flyers"
              class="text-xs text-moss-400 hover:underline"
            >
              Рассылка
            </RouterLink>
          </div>
          <ul
            v-if="upcoming.length"
            class="flex flex-col gap-2"
          >
            <li
              v-for="item in upcoming"
              :key="item.id"
              class="flex gap-3 rounded-xl bg-[var(--desk-elevated)]/80 px-3.5 py-3 ring-1 ring-[var(--desk-line)]"
            >
              <span class="mt-1.5 size-2 shrink-0 rounded-full bg-moss-500/80" />
              <div class="min-w-0">
                <p class="text-sm font-medium">
                  {{ item.title }}
                </p>
                <p class="mt-0.5 text-xs text-[var(--desk-muted)]">
                  {{ item.when }} · {{ item.place }}
                  · {{ flyerStatusLabel[item.status] || item.status }}
                </p>
              </div>
            </li>
          </ul>
          <p
            v-else
            class="text-sm text-[var(--desk-muted)]"
          >
            Пока пусто.
          </p>
        </section>

        <section class="flex flex-col gap-4">
          <div class="desk-surface p-4 sm:p-5">
            <div class="mb-3 flex items-baseline justify-between">
              <h3 class="font-display text-base font-semibold">
                Каналы
              </h3>
              <RouterLink
                v-if="isOperator"
                to="/channels"
                class="text-xs text-moss-400 hover:underline"
              >
                Настроить
              </RouterLink>
            </div>
            <ul class="flex flex-col gap-2">
              <li
                v-for="ch in channels"
                :key="ch.id"
                class="flex items-center gap-3 rounded-xl bg-[var(--desk-elevated)]/80 px-3.5 py-2.5 ring-1 ring-[var(--desk-line)]"
              >
                <span class="grid size-7 place-items-center rounded-lg bg-moss-500/12 text-[10px] font-bold text-moss-400">
                  {{ ch.short }}
                </span>
                <div class="min-w-0 flex-1">
                  <p class="text-sm font-medium">
                    {{ channelMeta[ch.id]?.label || ch.name }}
                  </p>
                </div>
                <span
                  class="text-[11px]"
                  :class="statusClass(ch.status)"
                >
                  {{ statusLabel(ch.status) }}
                </span>
              </li>
            </ul>
            <p
              v-if="!channels.length && !channelsError"
              class="text-sm text-[var(--desk-muted)]"
            >
              Загружаю…
            </p>
            <div
              v-else-if="channelsError && !channels.length"
              class="flex flex-col items-start gap-2"
            >
              <p class="text-sm text-ember-400">
                {{ channelsError }}
              </p>
              <button
                type="button"
                class="btn btn-ghost btn-sm"
                @click="refreshChannels"
              >
                Обновить
              </button>
            </div>
          </div>

          <div
            v-if="lastUrgent"
            class="rounded-2xl border border-ember-500/30 bg-ember-500/10 px-4 py-3.5"
          >
            <div class="mb-1.5 flex items-center gap-2">
              <Megaphone class="size-3.5 text-ember-400" />
              <span class="text-[11px] font-semibold uppercase tracking-[0.12em] text-ember-400">
                Последнее срочное
              </span>
              <span class="ms-auto text-[11px] text-[var(--desk-muted)]">
                {{ formatWhen(lastUrgent.createdAt) }}
              </span>
            </div>
            <p class="text-sm leading-snug">
              {{ lastUrgent.text }}
            </p>
            <div class="mt-2.5 flex flex-wrap gap-1">
              <span
                v-for="c in lastUrgent.channels"
                :key="c"
                class="badge"
              >
                {{ channelMeta[c]?.label || c }}
              </span>
            </div>
          </div>
        </section>
      </div>
    </div>
  </PageShell>
</template>
