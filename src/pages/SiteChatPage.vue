<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { Check, ChevronLeft, ImagePlus, Loader2, Send, X } from 'lucide-vue-next'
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
  doneBy?: string | null
  rejected?: boolean
  rejectedBy?: string | null
  rejectNote?: string
}

type PendingPhoto = {
  id: string
  file: File | null
  previewUrl: string
  name: string
  status: 'processing' | 'ready' | 'error'
  error?: string
}

const MAX_PHOTOS = 8
const MAX_EDGE = 1920
const JPEG_QUALITY = 0.82
const OK_MIME = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif'])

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
const photos = ref<PendingPhoto[]>([])
const fileInput = ref<HTMLInputElement | null>(null)
const scroller = ref<HTMLElement | null>(null)
const isDesktop = ref(
  typeof window !== 'undefined' && window.matchMedia('(min-width: 1024px)').matches
)
const mobileChatOpen = ref(false)
const rejectMsgId = ref<string | null>(null)
const rejectNote = ref('')
const rejecting = ref(false)
let pollTimer: ReturnType<typeof setInterval> | null = null
let skipWatchLoad = false
let desktopMq: MediaQueryList | null = null

const isAdminView = computed(() => canSiteAdmin.value)
const activeThread = computed(() => threads.value.find(t => t.id === activeId.value) || null)
const showThreadList = computed(() =>
  isAdminView.value && (isDesktop.value || !mobileChatOpen.value)
)
const showConversation = computed(() =>
  !isAdminView.value || isDesktop.value || mobileChatOpen.value
)

const pageTitle = computed(() =>
  isAdminView.value && mobileChatOpen.value && activeThread.value?.orgLabel
    ? activeThread.value.orgLabel
    : (isAdminView.value && isDesktop.value && activeThread.value?.orgLabel
        ? activeThread.value.orgLabel
        : 'Единый Сайт')
)

const canCompose = computed(() => Boolean(activeId.value) || isMember.value)
const readyPhotos = computed(() => photos.value.filter(p => p.status === 'ready' && p.file))
const photosBusy = computed(() => photos.value.some(p => p.status === 'processing'))
const canSend = computed(() =>
  canCompose.value
  && !sending.value
  && !photosBusy.value
  && (Boolean(text.value.trim()) || readyPhotos.value.length > 0)
)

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

function revokePreview(p: PendingPhoto) {
  if (p.previewUrl.startsWith('blob:')) URL.revokeObjectURL(p.previewUrl)
}

function loadImageElement(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file)
    const img = new Image()
    img.onload = () => {
      URL.revokeObjectURL(url)
      resolve(img)
    }
    img.onerror = () => {
      URL.revokeObjectURL(url)
      reject(new Error('decode'))
    }
    img.src = url
  })
}

async function fileToJpeg(file: File): Promise<File> {
  let source: ImageBitmap | HTMLImageElement
  let closeBitmap: ImageBitmap | null = null
  try {
    closeBitmap = await createImageBitmap(file, { imageOrientation: 'from-image' })
    source = closeBitmap
  } catch {
    source = await loadImageElement(file)
  }

  const w = source.width
  const h = source.height
  const scale = Math.min(1, MAX_EDGE / Math.max(w, h))
  const cw = Math.max(1, Math.round(w * scale))
  const ch = Math.max(1, Math.round(h * scale))
  const canvas = document.createElement('canvas')
  canvas.width = cw
  canvas.height = ch
  const ctx = canvas.getContext('2d')
  if (!ctx) {
    closeBitmap?.close()
    throw new Error('canvas')
  }
  ctx.drawImage(source, 0, 0, cw, ch)
  closeBitmap?.close()

  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error('jpeg'))),
      'image/jpeg',
      JPEG_QUALITY
    )
  })

  const base = file.name.replace(/\.[^.]+$/, '') || 'photo'
  return new File([blob], `${base}.jpg`, { type: 'image/jpeg' })
}

async function preparePhoto(file: File): Promise<File> {
  const mime = (file.type || '').toLowerCase()
  const lightEnough = file.size <= 2.5 * 1024 * 1024
  // HEIC/пустой mime/жирные кадры с iPhone — в JPEG, иначе сервер/multipart отваливаются
  if (OK_MIME.has(mime) && lightEnough) return file
  return fileToJpeg(file)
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
      if (isAdminView.value && !isDesktop.value) mobileChatOpen.value = true
    } else if (activeId.value && threads.value.some(t => t.id === activeId.value)) {
      // keep
    } else if (isMember.value && threads.value[0]) {
      activeId.value = threads.value[0].id
    } else if (isAdminView.value && isDesktop.value && threads.value[0]) {
      activeId.value = threads.value[0].id
    } else if (!mobileChatOpen.value) {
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

async function pickFiles(ev: Event) {
  const input = ev.target as HTMLInputElement
  const list = Array.from(input.files || [])
  input.value = ''
  const room = MAX_PHOTOS - photos.value.length
  if (room <= 0) {
    toast.add({ title: 'Лимит', description: `Максимум ${MAX_PHOTOS} фото`, tone: 'warning' })
    return
  }

  for (const file of list.slice(0, room)) {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
    const previewUrl = URL.createObjectURL(file)
    const pending: PendingPhoto = {
      id,
      file: null,
      previewUrl,
      name: file.name,
      status: 'processing'
    }
    photos.value.push(pending)
    try {
      const prepared = await preparePhoto(file)
      const i = photos.value.findIndex(p => p.id === id)
      if (i < 0) {
        URL.revokeObjectURL(previewUrl)
        continue
      }
      revokePreview(photos.value[i])
      photos.value[i] = {
        id,
        file: prepared,
        previewUrl: URL.createObjectURL(prepared),
        name: prepared.name,
        status: 'ready'
      }
    } catch {
      const i = photos.value.findIndex(p => p.id === id)
      if (i >= 0) {
        photos.value[i] = {
          ...photos.value[i],
          file: null,
          status: 'error',
          error: 'не удалось обработать'
        }
      }
      toast.add({
        title: 'Фото',
        description: 'Не принялось. Попробуй ещё раз или выбери JPEG.',
        tone: 'error'
      })
    }
  }
}

function removePhoto(id: string) {
  const i = photos.value.findIndex(p => p.id === id)
  if (i < 0) return
  revokePreview(photos.value[i])
  photos.value.splice(i, 1)
}

function clearPhotos() {
  for (const p of photos.value) revokePreview(p)
  photos.value = []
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
  if (sending.value) return
  const bodyText = text.value.trim()
  if (!bodyText && !readyPhotos.value.length) return
  if (photosBusy.value) {
    toast.add({ title: 'Подожди', description: 'Фото ещё обрабатывается', tone: 'warning' })
    return
  }
  sending.value = true
  try {
    const tid = await ensureMemberThread()
    if (!tid) return

    const fd = new FormData()
    if (bodyText) fd.append('text', bodyText)
    for (const p of readyPhotos.value) {
      if (p.file) fd.append('files', p.file, p.file.name)
    }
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
    clearPhotos()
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
  if (!canSiteAdmin.value || msg.from !== 'member') return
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
  const same = activeId.value === id
  activeId.value = id
  mobileChatOpen.value = true
  rejectMsgId.value = null
  rejectNote.value = ''
  if (route.query.thread !== id) {
    router.replace({ query: { ...route.query, thread: id } })
  }
  if (same) loadMessages().catch(() => {})
}

function closeMobileChat() {
  mobileChatOpen.value = false
  rejectMsgId.value = null
  rejectNote.value = ''
  if (route.query.thread) {
    const next = { ...route.query }
    delete next.thread
    router.replace({ query: next })
  }
}

function startReject(msg: ChatMessage) {
  rejectMsgId.value = msg.id
  rejectNote.value = ''
}

function cancelReject() {
  rejectMsgId.value = null
  rejectNote.value = ''
}

async function rejectMessage(msg: ChatMessage, rejected = true) {
  if (!canSiteAdmin.value || msg.from !== 'member') return
  const note = rejectNote.value.trim()
  if (rejected && !note) {
    toast.add({ title: 'Причина', description: 'Напиши, почему отклоняешь', tone: 'warning' })
    return
  }
  rejecting.value = true
  try {
    const res = await apiFetch(`/api/site-chats/messages/${msg.id}/reject`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(rejected ? { rejected: true, note } : { rejected: false })
    })
    const data = await res.json().catch(() => ({})) as { ok?: boolean, message?: ChatMessage, error?: string }
    if (!res.ok || !data.ok || !data.message) {
      toast.add({ title: 'Отклонение', description: data.error || `HTTP ${res.status}`, tone: 'error' })
      return
    }
    const i = messages.value.findIndex(m => m.id === msg.id)
    if (i >= 0) messages.value[i] = data.message
    rejectMsgId.value = null
    rejectNote.value = ''
    await loadThreads()
  } catch (err) {
    toast.add({
      title: 'Сеть',
      description: err instanceof Error ? err.message : 'ошибка',
      tone: 'error'
    })
  } finally {
    rejecting.value = false
  }
}

function syncDesktop() {
  isDesktop.value = Boolean(desktopMq?.matches)
  if (!isDesktop.value) return
  mobileChatOpen.value = Boolean(activeId.value)
  if (!activeId.value && threads.value[0]) activeId.value = threads.value[0].id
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
  desktopMq = window.matchMedia('(min-width: 1024px)')
  syncDesktop()
  desktopMq.addEventListener('change', syncDesktop)
  await loadThreads()
  if (showConversation.value) await loadMessages()
  pollTimer = setInterval(async () => {
    await loadThreads()
    if (showConversation.value) await loadMessages(true)
  }, 12_000)
})

onUnmounted(() => {
  if (pollTimer) clearInterval(pollTimer)
  desktopMq?.removeEventListener('change', syncDesktop)
  clearPhotos()
})
</script>

<template>
  <PageShell
    :title="pageTitle"
    flush
  >
    <template
      v-if="isAdminView && !isDesktop && mobileChatOpen"
      #leading
    >
      <button
        type="button"
        class="btn btn-ghost btn-sm"
        aria-label="К списку чатов"
        @click="closeMobileChat"
      >
        <ChevronLeft class="size-4" />
      </button>
    </template>
    <div class="flex min-h-0 flex-1 flex-col overflow-hidden lg:flex-row">
      <aside
        v-if="isAdminView"
        class="min-h-0 flex-col border-[var(--desk-line)] lg:w-72 lg:border-r"
        :class="showThreadList ? 'flex min-h-0 flex-1 lg:flex-none' : 'hidden lg:flex'"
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
              {{ t.lastPreview?.hasImages && !t.lastPreview?.text ? 'фото' : (t.lastPreview?.text || 'нет сообщений') }}
            </span>
          </button>
          <p
            v-if="!threads.length && !loadingThreads"
            class="px-3 py-6 text-sm text-[var(--desk-muted)]"
          >
            Пока пусто.
          </p>
        </div>
      </aside>

      <section
        class="min-h-0 min-w-0 flex-1 flex-col"
        :class="showConversation ? 'flex' : 'hidden lg:flex'"
      >
        <div
          ref="scroller"
          class="min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain px-4 py-4 sm:px-5"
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
            {{ isMember ? 'Пока пусто.' : 'Нет сообщений.' }}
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
              <div
                v-if="msg.from === 'member' && (msg.done || msg.rejected || canSiteAdmin)"
                class="mt-2 flex flex-col gap-2"
              >
                <div class="flex flex-wrap items-center gap-2">
                  <span
                    v-if="msg.done"
                    class="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[11px] font-medium text-emerald-600 dark:text-emerald-300"
                  >
                    <Check class="size-3" />
                    выполнено{{ msg.doneBy ? ` · ${msg.doneBy}` : '' }}
                  </span>
                  <span
                    v-if="msg.rejected"
                    class="inline-flex items-center gap-1 rounded-full bg-red-500/15 px-2 py-0.5 text-[11px] font-medium text-red-600 dark:text-red-300"
                  >
                    отклонено{{ msg.rejectedBy ? ` · ${msg.rejectedBy}` : '' }}
                  </span>
                  <button
                    v-if="canSiteAdmin && !msg.rejected"
                    type="button"
                    class="btn btn-ghost btn-sm text-[11px]"
                    @click="toggleDone(msg)"
                  >
                    {{ msg.done ? 'Снять' : 'Выполнено' }}
                  </button>
                  <button
                    v-if="canSiteAdmin && !msg.done && !msg.rejected"
                    type="button"
                    class="btn btn-ghost btn-sm text-[11px]"
                    @click="startReject(msg)"
                  >
                    Отклонить
                  </button>
                  <button
                    v-if="canSiteAdmin && msg.rejected"
                    type="button"
                    class="btn btn-ghost btn-sm text-[11px]"
                    @click="rejectMessage(msg, false)"
                  >
                    Снять
                  </button>
                </div>
                <p
                  v-if="msg.rejected && msg.rejectNote"
                  class="whitespace-pre-wrap text-xs text-red-600/90 dark:text-red-300/90"
                >
                  {{ msg.rejectNote }}
                </p>
                <div
                  v-if="canSiteAdmin && rejectMsgId === msg.id"
                  class="flex flex-col gap-2"
                >
                  <textarea
                    v-model="rejectNote"
                    rows="2"
                    class="textarea resize-none text-sm"
                    placeholder="Почему отклоняешь…"
                    :disabled="rejecting"
                  />
                  <div class="flex flex-wrap justify-end gap-2">
                    <button
                      type="button"
                      class="btn btn-ghost btn-sm"
                      :disabled="rejecting"
                      @click="cancelReject"
                    >
                      Назад
                    </button>
                    <button
                      type="button"
                      class="btn btn-danger btn-sm"
                      :disabled="rejecting || !rejectNote.trim()"
                      @click="rejectMessage(msg, true)"
                    >
                      {{ rejecting ? '…' : 'Отклонить' }}
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </article>
        </div>

        <form
          class="site-chat-composer shrink-0 border-t border-[var(--desk-line)] bg-[var(--desk-elevated)]/90 px-3 pt-3 backdrop-blur-md sm:px-4"
          @submit.prevent="send"
        >
          <div
            v-if="photos.length"
            class="mb-3 flex gap-2 overflow-x-auto pb-1"
          >
            <div
              v-for="p in photos"
              :key="p.id"
              class="relative h-20 w-20 shrink-0 overflow-hidden rounded-xl ring-1 ring-[var(--desk-line)]"
            >
              <img
                :src="p.previewUrl"
                alt=""
                class="h-full w-full object-cover"
              >
              <span
                class="absolute inset-x-0 bottom-0 px-1 py-0.5 text-center text-[10px] font-semibold"
                :class="p.status === 'ready'
                  ? 'bg-emerald-600/85 text-white'
                  : p.status === 'error'
                    ? 'bg-ember-600/90 text-white'
                    : 'bg-black/65 text-white'"
              >
                <template v-if="p.status === 'ready'">готово</template>
                <template v-else-if="p.status === 'error'">ошибка</template>
                <template v-else>…</template>
              </span>
              <button
                type="button"
                class="absolute right-1 top-1 grid size-7 place-items-center rounded-full bg-black/55 text-white"
                aria-label="Убрать фото"
                @click="removePhoto(p.id)"
              >
                <X class="size-3.5" />
              </button>
            </div>
          </div>

          <input
            ref="fileInput"
            type="file"
            accept="image/*,image/jpeg,image/png,image/webp,image/gif,.jpg,.jpeg,.png,.webp,.gif"
            multiple
            class="hidden"
            @change="pickFiles"
          >

          <textarea
            v-model="text"
            rows="2"
            class="mb-3 min-h-12 w-full resize-none rounded-xl border border-[var(--desk-line)] bg-[var(--desk-shell)] px-3 py-3 text-base text-[var(--desk-ink)] outline-none focus:border-moss-500/50"
            :placeholder="isMember ? 'Сообщение…' : 'Ответ…'"
            :disabled="!canCompose || sending"
            @keydown.enter.exact.prevent="send"
          />

          <div class="flex items-stretch gap-2">
            <button
              type="button"
              class="btn btn-outline inline-flex min-h-12 min-w-12 shrink-0 items-center justify-center"
              aria-label="Прикрепить фото"
              :disabled="!canCompose || sending || photos.length >= MAX_PHOTOS"
              @click="fileInput?.click()"
            >
              <ImagePlus class="size-5" />
            </button>
            <button
              type="submit"
              class="btn btn-primary min-h-12 flex-1 gap-2 text-base"
              :disabled="!canSend"
            >
              <Loader2
                v-if="sending || photosBusy"
                class="size-5 animate-spin"
              />
              <Send
                v-else
                class="size-5"
              />
              {{ sending ? 'Отправляю…' : photosBusy ? 'Фото…' : 'Отправить' }}
            </button>
          </div>
        </form>
      </section>
    </div>
  </PageShell>
</template>

<style scoped>
.site-chat-composer {
  padding-bottom: max(0.75rem, env(safe-area-inset-bottom, 0px));
}
</style>
