<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { Check, ImagePlus, Paperclip, Send } from 'lucide-vue-next'
import PageShell from '@/components/PageShell.vue'
import { apiFetch, useAuth } from '@/composables/useAuth'
import { useToast } from '@/composables/useToast'

type Thread = {
  id: string
  orgId: string
  orgLabel: string
  lastMessageAt?: string | null
  openCount?: number
  lastPreview?: {
    text?: string
    from?: string
    createdAt?: string
    hasImages?: boolean
  } | null
}

type ChatMessage = {
  id: string
  threadId: string
  from: string
  authorLabel: string
  text: string
  images?: string[]
  createdAt: string
  done?: boolean
  doneAt?: string | null
  doneBy?: string | null
}

const toast = useToast()
const route = useRoute()
const router = useRouter()
const { canSiteAdmin, isMember, authedImageUrl } = useAuth()

const threads = ref<Thread[]>([])
const messages = ref<ChatMessage[]>([])
const activeId = ref<string | null>(null)
const loadingThreads = ref(false)
const loadingMessages = ref(false)
const sending = ref(false)
const text = ref('')
const files = ref<File[]>([])
const fileInput = ref<HTMLInputElement | null>(null)
const scroller = ref<HTMLElement | null>(null)
let pollTimer: ReturnType<typeof setInterval> | null = null
let skipWatchLoad = false

const isAdminView = computed(() => canSiteAdmin.value)
const activeThread = computed(() => threads.value.find(t => t.id === activeId.value) || null)

const pageTitle = computed(() =>
  isAdminView.value && activeThread.value?.orgLabel
    ? activeThread.value.orgLabel
    : 'Единый Сайт'
)

const canCompose = computed(() => Boolean(activeId.value) || isMember.value)

function fmtTime(iso?: string | null) {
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

async function scrollBottom() {
  await nextTick()
  const el = scroller.value
  if (el) el.scrollTop = el.scrollHeight
}

async function loadThreads() {
  loadingThreads.value = true
  try {
    const res = await apiFetch('/api/site-chats')
    const data = await res.json().catch(() => ({})) as { ok?: boolean, threads?: Thread[], error?: string }
    if (!res.ok || !data.ok) {
      toast.add({ title: 'Чаты', description: data.error || `HTTP ${res.status}`, tone: 'error' })
      return
    }
    threads.value = data.threads || []

    const q = typeof route.query.thread === 'string' ? route.query.thread : ''
    skipWatchLoad = true
    if (q && threads.value.some(t => t.id === q)) {
      activeId.value = q
    } else if (activeId.value && threads.value.some(t => t.id === activeId.value)) {
      // keep
    } else if (threads.value[0]) {
      activeId.value = threads.value[0].id
    } else {
      activeId.value = null
    }
    await nextTick()
    skipWatchLoad = false
  } catch (err) {
    toast.add({
      title: 'Сеть',
      description: err instanceof Error ? err.message : 'ошибка',
      tone: 'error'
    })
  } finally {
    loadingThreads.value = false
  }
}

async function loadMessages(silent = false) {
  if (!activeId.value) {
    messages.value = []
    return
  }
  if (!silent) loadingMessages.value = true
  try {
    const res = await apiFetch(`/api/site-chats/${activeId.value}/messages`)
    const data = await res.json().catch(() => ({})) as {
      ok?: boolean
      messages?: ChatMessage[]
      thread?: Thread
      error?: string
    }
    if (!res.ok || !data.ok) {
      if (!silent) {
        toast.add({ title: 'Сообщения', description: data.error || `HTTP ${res.status}`, tone: 'error' })
      }
      return
    }
    messages.value = data.messages || []
    if (data.thread) {
      const i = threads.value.findIndex(t => t.id === data.thread!.id)
      if (i >= 0) threads.value[i] = { ...threads.value[i], ...data.thread }
    }
    if (!silent) await scrollBottom()
  } finally {
    if (!silent) loadingMessages.value = false
  }
}

function pickFiles(ev: Event) {
  const input = ev.target as HTMLInputElement
  const list = Array.from(input.files || [])
  files.value = [...files.value, ...list].slice(0, 8)
  input.value = ''
}

function removeFile(idx: number) {
  files.value.splice(idx, 1)
}

async function ensureMemberThread(): Promise<string | null> {
  if (activeId.value) return activeId.value
  if (!isMember.value) return null
  const created = await apiFetch('/api/site-chats', { method: 'POST' })
  const body = await created.json().catch(() => ({})) as { ok?: boolean, thread?: Thread, error?: string }
  if (!created.ok || !body.thread) {
    toast.add({ title: 'Чат', description: body.error || `HTTP ${created.status}`, tone: 'error' })
    return null
  }
  skipWatchLoad = true
  activeId.value = body.thread.id
  await nextTick()
  skipWatchLoad = false
  return body.thread.id
}

async function send() {
  const bodyText = text.value.trim()
  if (!bodyText && !files.value.length) return
  sending.value = true
  try {
    const tid = await ensureMemberThread()
    if (!tid) return

    const fd = new FormData()
    if (bodyText) fd.append('text', bodyText)
    for (const f of files.value) fd.append('files', f)
    const res = await apiFetch(`/api/site-chats/${tid}/messages`, {
      method: 'POST',
      body: fd
    })
    const data = await res.json().catch(() => ({})) as { ok?: boolean, error?: string, message?: ChatMessage }
    if (!res.ok || !data.ok) {
      toast.add({ title: 'Не отправилось', description: data.error || `HTTP ${res.status}`, tone: 'error' })
      return
    }
    text.value = ''
    files.value = []
    await loadThreads()
    await loadMessages(true)
    await scrollBottom()
  } catch (err) {
    toast.add({
      title: 'Сеть',
      description: err instanceof Error ? err.message : 'ошибка',
      tone: 'error'
    })
  } finally {
    sending.value = false
  }
}

async function toggleDone(msg: ChatMessage) {
  if (!canSiteAdmin.value) return
  try {
    const res = await apiFetch(`/api/site-chats/messages/${msg.id}/done`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ done: !msg.done })
    })
    const data = await res.json().catch(() => ({})) as { ok?: boolean, message?: ChatMessage, error?: string }
    if (!res.ok || !data.ok || !data.message) {
      toast.add({ title: 'Отметка', description: data.error || `HTTP ${res.status}`, tone: 'error' })
      return
    }
    const i = messages.value.findIndex(m => m.id === msg.id)
    if (i >= 0) messages.value[i] = data.message
    await loadThreads()
  } catch (err) {
    toast.add({
      title: 'Сеть',
      description: err instanceof Error ? err.message : 'ошибка',
      tone: 'error'
    })
  }
}

function selectThread(id: string) {
  activeId.value = id
  if (route.query.thread !== id) {
    router.replace({ query: { ...route.query, thread: id } })
  }
}

function isMine(msg: ChatMessage) {
  if (isMember.value) return msg.from === 'member'
  return msg.from === 'site_admin' || msg.from === 'digital'
}

watch(activeId, async (id) => {
  if (skipWatchLoad) return
  if (id) await loadMessages()
  else messages.value = []
})

onMounted(async () => {
  await loadThreads()
  await loadMessages()
  pollTimer = setInterval(async () => {
    await loadThreads()
    await loadMessages(true)
  }, 12_000)
})

onUnmounted(() => {
  if (pollTimer) clearInterval(pollTimer)
})
</script>

<template>
  <PageShell :title="pageTitle">
    <div class="flex h-[calc(100svh-3.5rem)] min-h-0 flex-col lg:flex-row">
      <aside
        v-if="isAdminView"
        class="flex max-h-48 shrink-0 flex-col border-b border-[var(--desk-line)] lg:max-h-none lg:w-72 lg:border-b-0 lg:border-r"
      >
        <div class="px-3 py-2 text-[11px] uppercase tracking-[0.12em] text-[var(--desk-muted)]">
          Чаты {{ loadingThreads ? '…' : `(${threads.length})` }}
        </div>
        <div class="min-h-0 flex-1 overflow-auto">
          <button
            v-for="t in threads"
            :key="t.id"
            type="button"
            class="flex w-full flex-col gap-0.5 border-b border-[var(--desk-line)]/60 px-3 py-2.5 text-left transition-colors"
            :class="activeId === t.id ? 'bg-moss-500/10' : 'hover:bg-[var(--desk-elevated)]'"
            @click="selectThread(t.id)"
          >
            <span class="flex items-center gap-2">
              <span class="min-w-0 flex-1 truncate text-sm font-medium">{{ t.orgLabel }}</span>
              <span
                v-if="t.openCount"
                class="rounded-full bg-amber-500/20 px-1.5 text-[10px] font-semibold text-amber-600 dark:text-amber-300"
              >{{ t.openCount }}</span>
            </span>
            <span class="truncate text-[11px] text-[var(--desk-muted)]">
              {{ t.lastPreview?.hasImages && !t.lastPreview?.text ? '📷 фото' : (t.lastPreview?.text || 'нет сообщений') }}
            </span>
          </button>
          <p
            v-if="!threads.length && !loadingThreads"
            class="px-3 py-6 text-sm text-[var(--desk-muted)]"
          >
            Пока пусто — группы ещё не писали.
          </p>
        </div>
      </aside>

      <section class="flex min-h-0 min-w-0 flex-1 flex-col">
        <div
          ref="scroller"
          class="min-h-0 flex-1 space-y-3 overflow-auto px-4 py-4 sm:px-5"
        >
          <p
            v-if="loadingMessages"
            class="text-sm text-[var(--desk-muted)]"
          >
            Загрузка…
          </p>
          <p
            v-else-if="isAdminView && !activeId"
            class="text-sm text-[var(--desk-muted)]"
          >
            Выбери чат слева.
          </p>
          <p
            v-else-if="!messages.length"
            class="text-sm text-[var(--desk-muted)]"
          >
            {{ isMember ? 'Напиши на Единый Сайт — текст и фото.' : 'В этом чате ещё нет сообщений.' }}
          </p>

          <article
            v-for="msg in messages"
            :key="msg.id"
            class="flex"
            :class="isMine(msg) ? 'justify-end' : 'justify-start'"
          >
            <div
              class="max-w-[min(100%,28rem)] rounded-2xl px-3.5 py-2.5"
              :class="isMine(msg)
                ? 'bg-moss-500/20 ring-1 ring-moss-400/25'
                : 'bg-[var(--desk-elevated)] ring-1 ring-[var(--desk-line)]'"
            >
              <div class="mb-1 flex items-center gap-2 text-[11px] text-[var(--desk-muted)]">
                <span class="font-medium text-[var(--desk-ink)]/80">{{ msg.authorLabel }}</span>
                <span>{{ fmtTime(msg.createdAt) }}</span>
              </div>
              <p
                v-if="msg.text"
                class="whitespace-pre-wrap text-sm leading-relaxed"
              >{{ msg.text }}</p>
              <div
                v-if="msg.images?.length"
                class="mt-2 flex flex-wrap gap-2"
              >
                <a
                  v-for="(img, idx) in msg.images"
                  :key="idx"
                  :href="authedImageUrl(img) || img"
                  target="_blank"
                  rel="noopener"
                  class="block overflow-hidden rounded-xl ring-1 ring-[var(--desk-line)]"
                >
                  <img
                    :src="authedImageUrl(img) || img"
                    alt=""
                    class="max-h-48 max-w-[12rem] object-cover"
                  >
                </a>
              </div>
              <div class="mt-2 flex items-center gap-2">
                <span
                  v-if="msg.done"
                  class="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[11px] font-medium text-emerald-600 dark:text-emerald-300"
                >
                  <Check class="size-3" />
                  выполнено{{ msg.doneBy ? ` · ${msg.doneBy}` : '' }}
                </span>
                <button
                  v-if="canSiteAdmin"
                  type="button"
                  class="btn btn-ghost btn-sm text-[11px]"
                  @click="toggleDone(msg)"
                >
                  {{ msg.done ? 'Снять' : 'Выполнено' }}
                </button>
              </div>
            </div>
          </article>
        </div>

        <form
          class="shrink-0 border-t border-[var(--desk-line)] bg-[var(--desk-elevated)]/60 px-3 py-3 sm:px-4"
          @submit.prevent="send"
        >
          <div
            v-if="files.length"
            class="mb-2 flex flex-wrap gap-2"
          >
            <span
              v-for="(f, i) in files"
              :key="i"
              class="inline-flex items-center gap-1 rounded-lg bg-[var(--desk-shell)] px-2 py-1 text-[11px] ring-1 ring-[var(--desk-line)]"
            >
              <Paperclip class="size-3" />
              <span class="max-w-[8rem] truncate">{{ f.name }}</span>
              <button
                type="button"
                class="text-[var(--desk-muted)] hover:text-[var(--desk-ink)]"
                @click="removeFile(i)"
              >×</button>
            </span>
          </div>
          <div class="flex items-end gap-2">
            <input
              ref="fileInput"
              type="file"
              accept="image/jpeg,image/png,image/webp,image/gif"
              multiple
              class="hidden"
              @change="pickFiles"
            >
            <button
              type="button"
              class="btn btn-ghost btn-sm"
              aria-label="Прикрепить фото"
              :disabled="!canCompose || sending"
              @click="fileInput?.click()"
            >
              <ImagePlus class="size-4" />
            </button>
            <textarea
              v-model="text"
              rows="2"
              class="field min-h-[2.75rem] flex-1 resize-none"
              :placeholder="isMember ? 'Сообщение на Единый Сайт…' : 'Ответ группе…'"
              :disabled="!canCompose || sending"
              @keydown.enter.exact.prevent="send"
            />
            <button
              type="submit"
              class="btn btn-primary btn-sm"
              :disabled="!canCompose || sending || (!text.trim() && !files.length)"
            >
              <Send class="size-3.5" />
              {{ sending ? '…' : 'Отправить' }}
            </button>
          </div>
        </form>
      </section>
    </div>
  </PageShell>
</template>
