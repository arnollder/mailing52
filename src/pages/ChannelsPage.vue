<script setup lang="ts">
import { nextTick, onUnmounted, ref } from 'vue'
import { RefreshCw, X } from 'lucide-vue-next'
import PageShell from '@/components/PageShell.vue'
import {
  statusClass,
  statusLabel,
  useChannels
} from '@/composables/useChannels'
import { apiFetch } from '@/composables/useAuth'
import { useToast } from '@/composables/useToast'

const { channels, loading, error, onlineCount, refresh } = useChannels()
const toast = useToast()
const qrBusy = ref(false)
const qrHtml = ref('')
const qrDialog = ref<HTMLDialogElement | null>(null)
let qrTimer: ReturnType<typeof setInterval> | null = null

function stripRefresh(html: string) {
  return html.replace(/<meta[^>]*http-equiv=["']refresh["'][^>]*>/ig, '')
}

async function loadWaQrHtml() {
  const res = await apiFetch('/api/wa/qr')
  const html = await res.text()
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  qrHtml.value = stripRefresh(html)
}

async function openWaQr() {
  if (qrBusy.value) return
  qrBusy.value = true
  try {
    await loadWaQrHtml()
    await nextTick()
    qrDialog.value?.showModal()
    if (qrTimer) clearInterval(qrTimer)
    qrTimer = setInterval(() => {
      loadWaQrHtml().catch(() => {})
    }, 5000)
  } catch (err) {
    toast.add({
      title: 'QR WhatsApp',
      description: err instanceof Error ? err.message : 'не открылось',
      tone: 'error'
    })
  } finally {
    qrBusy.value = false
  }
}

function closeWaQr() {
  if (qrTimer) {
    clearInterval(qrTimer)
    qrTimer = null
  }
  if (qrDialog.value?.open) qrDialog.value.close()
  qrHtml.value = ''
}

onUnmounted(() => {
  if (qrTimer) clearInterval(qrTimer)
})
</script>

<template>
  <PageShell title="Каналы">
    <div class="desk-page-enter mx-auto flex w-full min-w-0 max-w-5xl flex-col gap-6 p-4 sm:p-6">
      <div class="desk-surface-soft flex flex-wrap items-center justify-between gap-3 rounded-2xl px-5 py-4">
        <p class="text-xs text-[var(--desk-muted)]">
          Онлайн: <span class="text-moss-400">{{ onlineCount }}</span> / {{ channels.length || 3 }}
          <span v-if="loading"> · обновляю…</span>
          <span
            v-if="error"
            class="ms-2 text-ember-400"
          >API: {{ error }}</span>
        </p>
        <button
          type="button"
          class="btn btn-ghost btn-sm"
          :disabled="loading"
          @click="refresh"
        >
          <RefreshCw
            class="size-3.5"
            :class="loading ? 'animate-spin' : ''"
          />
          Обновить
        </button>
      </div>

      <div class="grid min-w-0 grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
        <article
          v-for="ch in channels"
          :key="ch.id"
          class="desk-surface flex min-w-0 max-w-full flex-col gap-3 overflow-hidden rounded-2xl p-4"
        >
          <div class="flex min-w-0 items-start gap-2.5">
            <span class="grid size-9 shrink-0 place-items-center rounded-xl bg-moss-500/12 text-xs font-bold text-moss-400 ring-1 ring-moss-400/25">
              {{ ch.short }}
            </span>
            <div class="min-w-0 flex-1 overflow-hidden">
              <div class="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5">
                <h3 class="text-sm font-semibold">
                  {{ ch.name }}
                </h3>
                <span
                  class="text-[11px]"
                  :class="statusClass(ch.status)"
                >
                  {{ statusLabel(ch.status) }}
                </span>
              </div>
              <p
                v-if="ch.title"
                class="mt-0.5 truncate text-[11px] text-[var(--desk-muted)]"
              >
                {{ ch.title }}
              </p>
            </div>
          </div>

          <dl class="grid min-w-0 gap-2 text-xs">
            <div
              v-if="ch.chatId"
              class="min-w-0 overflow-hidden rounded-xl bg-[var(--desk-elevated)]/80 px-3 py-2 ring-1 ring-[var(--desk-line)]"
            >
              <dt class="text-[10px] uppercase tracking-wide text-[var(--desk-muted)]">
                chat / group id
              </dt>
              <dd class="mt-0.5 break-all font-mono text-[11px] [overflow-wrap:anywhere]">
                {{ ch.chatId }}
              </dd>
            </div>
            <div
              v-if="ch.botUsername"
              class="min-w-0 overflow-hidden rounded-xl bg-[var(--desk-elevated)]/80 px-3 py-2 ring-1 ring-[var(--desk-line)]"
            >
              <dt class="text-[10px] uppercase tracking-wide text-[var(--desk-muted)]">
                бот
              </dt>
              <dd class="mt-0.5 truncate">
                @{{ ch.botUsername }}
              </dd>
            </div>
            <div
              v-if="ch.link"
              class="min-w-0 overflow-hidden rounded-xl bg-[var(--desk-elevated)]/80 px-3 py-2 ring-1 ring-[var(--desk-line)]"
            >
              <dt class="text-[10px] uppercase tracking-wide text-[var(--desk-muted)]">
                ссылка
              </dt>
              <dd class="mt-0.5 min-w-0">
                <a
                  :href="ch.link"
                  class="block break-all text-moss-400 [overflow-wrap:anywhere] hover:underline"
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  {{ ch.link }}
                </a>
              </dd>
            </div>
            <div
              v-if="ch.id !== 'whatsapp'"
              class="min-w-0 overflow-hidden rounded-xl bg-[var(--desk-elevated)]/80 px-3 py-2 ring-1 ring-[var(--desk-line)]"
            >
              <dt class="text-[10px] uppercase tracking-wide text-[var(--desk-muted)]">
                токен в .env
              </dt>
              <dd class="mt-0.5">
                {{ ch.hasToken ? 'есть' : 'нет' }}
              </dd>
            </div>
            <div
              v-if="ch.detail"
              class="min-w-0 break-all overflow-hidden rounded-xl bg-ember-500/10 px-3 py-2 text-ember-300 ring-1 ring-ember-500/25 [overflow-wrap:anywhere]"
            >
              {{ ch.detail }}
            </div>
          </dl>

          <button
            v-if="ch.id === 'whatsapp' && ch.status !== 'connected'"
            type="button"
            class="btn btn-primary btn-sm btn-block"
            :disabled="qrBusy"
            @click="openWaQr"
          >
            {{ qrBusy ? 'Открываю…' : 'Открыть QR WhatsApp' }}
          </button>
        </article>
      </div>

      <p
        v-if="!loading && !channels.length && !error"
        class="text-sm text-[var(--desk-muted)]"
      >
        Каналов пока нет в ответе API.
      </p>
    </div>

    <dialog
      ref="qrDialog"
      class="site-chat-lightbox"
      aria-labelledby="wa-qr-title"
      @close="closeWaQr"
    >
      <div class="flex items-center justify-between gap-3 border-b border-[var(--desk-line)] px-4 py-3">
        <h2
          id="wa-qr-title"
          class="font-display text-sm font-semibold"
        >
          QR WhatsApp
        </h2>
        <button
          type="button"
          class="btn btn-ghost btn-sm"
          aria-label="Закрыть"
          @click="closeWaQr"
        >
          <X class="size-4" />
        </button>
      </div>
      <iframe
        v-if="qrHtml"
        class="h-[28rem] w-full bg-[#111]"
        title="QR WhatsApp"
        sandbox="allow-same-origin"
        :srcdoc="qrHtml"
      />
    </dialog>
  </PageShell>
</template>

<style scoped>
.site-chat-lightbox {
  width: min(28rem, calc(100vw - 2rem));
  margin: auto;
  padding: 0;
  border: 1px solid var(--desk-line);
  border-radius: 1rem;
  background: var(--desk-surface);
  color: var(--desk-ink);
}
.site-chat-lightbox::backdrop {
  background: rgb(0 0 0 / 0.55);
}
</style>
