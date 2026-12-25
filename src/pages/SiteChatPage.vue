<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { Check, CheckCheck, ChevronLeft, ChevronRight, ImagePlus, Loader2, Send, Trash2, X } from 'lucide-vue-next'
import PageShell from '@/components/PageShell.vue'
import { apiFetch, useAuth } from '@/composables/useAuth'
import { publishSiteChatOpenCount } from '@/composables/useSiteChatOpenCount'
import { fetchAuthedBlobUrl } from '@/composables/useAuthedBlob'
import { useToast } from '@/composables/useToast'

type Thread = {
  id: string
  orgId: string
  orgLabel: string
  lastMessageAt?: string | null
  openCount?: number
  unreadCount?: number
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
  read?: boolean
  readAt?: string | null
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
const { canSiteAdmin, isMember, isDev, me } = useAuth()
const blobMap = ref<Record<string, string>>({})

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
const lightboxDialog = ref<HTMLDialogElement | null>(null)
const lightboxImages = ref<string[]>([])
const lightboxIndex = ref(0)
const deleteDialog = ref<HTMLDialogElement | null>(null)
const deleteTarget = ref<ChatMessage | null>(null)
const deleteForAll = ref(true)
const deleting = ref(false)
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
const lightboxSrc = computed(() => {
  const img = lightboxImages.value[lightboxIndex.value]
  return img ? imageSrc(img) : ''
})
const lightboxHasMany = computed(() => lightboxImages.value.length > 1)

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
  if (!p.previewUrl.startsWith('blob:')) return
  if (lightboxImages.value.includes(p.previewUrl)) return
  URL.revokeObjectURL(p.previewUrl)
}

async function ensureBlob(url: string) {
  if (!url || url.startsWith('blob:') || url.startsWith('data:')) return
  if (blobMap.value[url]) return
  const blob = await fetchAuthedBlobUrl(url)
  if (blob) blobMap.value = { ...blobMap.value, [url]: blob }
}

function hydrateMessageBlobs(list: ChatMessage[]) {
  for (const msg of list) {
    for (const img of msg.images || []) {
      ensureBlob(img).catch(() => {})
    }
  }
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

async function loadThreads(silent = false) {
  if (!silent) loadingThreads.value = true
  try {
    const res = await apiFetch('/api/site-chats')
    const data = await res.json().catch(() => ({})) as { ok?: boolean, threads?: Thread[], error?: string }
    if (!res.ok || !data.ok) {
      if (!silent) toast.add({ title: 'Чаты', description: data.error || `HTTP ${res.status}`, tone: 'error' })
      return
    }
    threads.value = data.threads || []
    publishSiteChatOpenCount(threads.value)

    const q = typeof route.query.thread === 'string' ? route.query.thread : ''
    skipWatchLoad = true
    if (q && threads.value.some(t => t.id === q)) {
      activeId.value = q
      if (isAdminView.value && !isDesktop.value) mobileChatOpen.value = true
    } else if (activeId.value && threads.value.some(t => t.id === activeId.value)) {
      // keep
    } else if (isMember.value && activeId.value) {
      // keep: тред мог пропасть из списка, если все сообщения скрыты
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
    if (!silent) {
      toast.add({
        title: 'Сеть',
        description: err instanceof Error ? err.message : 'ошибка',
        tone: 'error'
      })
    }
  } finally {
    if (!silent) loadingThreads.value = false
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
    hydrateMessageBlobs(messages.value)
    if (data.thread) {
      const i = threads.value.findIndex(t => t.id === data.thread!.id)
      if (i >= 0) {
        const prev = threads.value[i]
        threads.value[i] = {
          ...prev,
          ...data.thread,
          lastPreview: prev.lastPreview,
          openCount: prev.openCount
        }
      }
    }
    pruneOpenOverlays()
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
    await loadMessages(true)
    await loadThreads(true)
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
  closeLightbox()
  closeDeleteDialog()
  if (route.query.thread !== id) {
    router.replace({ query: { ...route.query, thread: id } })
  }
  if (same) loadMessages().catch(() => {})
}

function closeMobileChat() {
  mobileChatOpen.value = false
  rejectMsgId.value = null
  rejectNote.value = ''
  closeLightbox()
  closeDeleteDialog()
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
  return canDelete(msg)
}

/** Сторона пузыря: мастер смотрит чат с двух сторон — группа слева, админ справа. */
function isOutgoing(msg: ChatMessage) {
  if (isDev.value) return msg.from !== 'member'
  return isMine(msg)
}

function showReadMark(msg: ChatMessage) {
  return isDev.value || isMine(msg)
}

function canDelete(msg: ChatMessage) {
  const role = me.value?.role
  if (role === 'member') return msg.from === 'member'
  if (role === 'site_admin') return msg.from === 'site_admin'
  if (role === 'digital') return msg.from === 'digital'
  if (role === 'dev') return msg.from === 'dev'
  return false
}

function pruneOpenOverlays() {
  if (deleteTarget.value && !deleting.value && !messages.value.some(m => m.id === deleteTarget.value!.id)) {
    closeDeleteDialog()
  }
  if (!lightboxDialog.value?.open || !lightboxImages.value.length) return
  const fromComposer = lightboxImages.value.every(img => img.startsWith('blob:') || img.startsWith('data:'))
  if (fromComposer) return
  const live = new Set(messages.value.flatMap(m => m.images || []))
  if (lightboxImages.value.some(img => !live.has(img))) closeLightbox()
}

async function openDeleteDialog(msg: ChatMessage) {
  if (!canDelete(msg) || deleting.value) return
  deleteTarget.value = msg
  deleteForAll.value = true
  await nextTick()
  deleteDialog.value?.showModal()
}

function closeDeleteDialog() {
  if (deleting.value) return
  deleteDialog.value?.close()
}

function onDeleteDialogClose() {
  if (deleting.value) return
  deleteTarget.value = null
  deleteForAll.value = true
}

function onDeleteDialogClick(ev: MouseEvent) {
  if (ev.target === deleteDialog.value) closeDeleteDialog()
}

async function confirmDelete() {
  const msg = deleteTarget.value
  if (!msg || deleting.value) return
  deleting.value = true
  try {
    const res = await apiFetch(`/api/site-chats/messages/${msg.id}/delete`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ scope: deleteForAll.value ? 'all' : 'self' })
    })
    const data = await res.json().catch(() => ({})) as { ok?: boolean, error?: string }
    if (!res.ok || !data.ok) {
      toast.add({ title: 'Удаление', description: data.error || `HTTP ${res.status}`, tone: 'error' })
      return
    }
    messages.value = messages.value.filter(m => m.id !== msg.id)
    if (msg.images?.some(img => lightboxImages.value.includes(img))) closeLightbox()
    deleting.value = false
    closeDeleteDialog()
    try {
      await loadThreads()
      await loadMessages(true)
    } catch {
      /* удаление уже прошло, лента догонит poll */
    }
  } catch (err) {
    toast.add({
      title: 'Сеть',
      description: err instanceof Error ? err.message : 'ошибка',
      tone: 'error'
    })
  } finally {
    deleting.value = false
  }
}

function imageSrc(img: string) {
  if (img.startsWith('blob:') || img.startsWith('data:')) return img
  return blobMap.value[img] || ''
}

async function openLightbox(images: string[], idx: number) {
  lightboxImages.value = images
  lightboxIndex.value = idx
  await nextTick()
  lightboxDialog.value?.showModal()
}

function closeLightbox() {
  lightboxDialog.value?.close()
}

function onLightboxDialogClick(ev: MouseEvent) {
  if (ev.target === lightboxDialog.value) closeLightbox()
}

function onLightboxClose() {
  const keep = new Set(photos.value.map(p => p.previewUrl))
  for (const img of lightboxImages.value) {
    if (img.startsWith('blob:') && !keep.has(img)) URL.revokeObjectURL(img)
  }
  lightboxImages.value = []
  lightboxIndex.value = 0
}

function lightboxPrev() {
  const n = lightboxImages.value.length
  if (n < 2) return
  lightboxIndex.value = (lightboxIndex.value - 1 + n) % n
}

function lightboxNext() {
  const n = lightboxImages.value.length
  if (n < 2) return
  lightboxIndex.value = (lightboxIndex.value + 1) % n
}

function onLightboxKey(ev: KeyboardEvent) {
  if (!lightboxDialog.value?.open) return
  if (ev.key === 'ArrowLeft') {
    ev.preventDefault()
    lightboxPrev()
  } else if (ev.key === 'ArrowRight') {
    ev.preventDefault()
    lightboxNext()
  }
}

function bindLightboxLightDismiss() {
  const dialog = lightboxDialog.value
  if (!dialog || 'closedBy' in HTMLDialogElement.prototype) return
  dialog.addEventListener('click', (event) => {
    if (event.target !== dialog) return
    const rect = dialog.getBoundingClientRect()
    const inside = (
      rect.top <= event.clientY
      && event.clientY <= rect.top + rect.height
      && rect.left <= event.clientX
      && event.clientX <= rect.left + rect.width
    )
    if (inside) return
    dialog.close()
  })
}

function chatVisible() {
  return typeof document === 'undefined' || document.visibilityState === 'visible'
}

async function syncChat(silent = false) {
  if (!chatVisible()) return
  if (showConversation.value) await loadMessages(silent)
  await loadThreads(true)
}

function onChatVisible() {
  if (!chatVisible()) return
  syncChat(true).catch(() => {})
}

watch(activeId, async (id) => {
  if (skipWatchLoad) return
  if (id) await syncChat()
  else messages.value = []
})

onMounted(async () => {
  desktopMq = window.matchMedia('(min-width: 1024px)')
  syncDesktop()
  desktopMq.addEventListener('change', syncDesktop)
  bindLightboxLightDismiss()
  window.addEventListener('keydown', onLightboxKey)
  document.addEventListener('visibilitychange', onChatVisible)
  await loadThreads()
  await syncChat()
  pollTimer = setInterval(() => {
    syncChat(true).catch(() => {})
  }, 12_000)
})

onUnmounted(() => {
  if (pollTimer) clearInterval(pollTimer)
  desktopMq?.removeEventListener('change', syncDesktop)
  window.removeEventListener('keydown', onLightboxKey)
  document.removeEventListener('visibilitychange', onChatVisible)
  closeLightbox()
  deleteDialog.value?.close()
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
            :class="t.unreadCount
              ? 'bg-moss-500/20 ring-1 ring-inset ring-moss-500/35'
              : (activeId === t.id ? 'bg-moss-500/10' : 'hover:bg-[var(--desk-elevated)]')"
            :aria-label="t.unreadCount ? `${t.orgLabel}, есть непрочитанные` : t.orgLabel"
            @click="selectThread(t.id)"
          >
            <span class="flex items-center gap-2">
              <span
                class="min-w-0 flex-1 truncate text-sm"
                :class="t.unreadCount ? 'font-semibold text-[var(--desk-ink)]' : 'font-medium'"
              >{{ t.orgLabel }}</span>
              <span
                v-if="t.openCount"
                class="rounded-full bg-amber-500/20 px-1.5 text-[10px] font-semibold text-amber-600 dark:text-amber-300"
                :aria-label="`Невыполненных: ${t.openCount}`"
              >{{ t.openCount }}</span>
            </span>
            <span
              class="truncate text-[11px]"
              :class="t.unreadCount ? 'font-medium text-[var(--desk-ink)]' : 'text-[var(--desk-muted)]'"
            >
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
            :class="isOutgoing(msg) ? 'justify-end' : 'justify-start'"
          >
            <div
              class="max-w-[min(100%,28rem)] rounded-2xl px-3.5 py-2.5"
              :class="isOutgoing(msg)
                ? 'bg-moss-500/20 ring-1 ring-moss-400/25'
                : 'bg-[var(--desk-elevated)] ring-1 ring-[var(--desk-line)]'"
            >
              <div class="mb-1 flex items-center gap-2 text-[11px] text-[var(--desk-muted)]">
                <span class="font-medium text-[var(--desk-ink)]/80">{{ msg.authorLabel }}</span>
                <span>{{ fmtTime(msg.createdAt) }}</span>
                <span
                  v-if="showReadMark(msg)"
                  class="inline-flex items-center"
                  :class="msg.read ? 'text-moss-500' : 'text-[var(--desk-muted)]'"
                  :title="msg.read ? 'Прочитано' : 'Отправлено'"
                  :aria-label="msg.read ? 'Прочитано' : 'Отправлено'"
                >
                  <CheckCheck
                    v-if="msg.read"
                    class="size-3.5"
                  />
                  <Check
                    v-else
                    class="size-3.5"
                  />
                </span>
                <button
                  v-if="canDelete(msg)"
                  type="button"
                  class="ml-auto grid size-7 place-items-center rounded-lg text-[var(--desk-muted)] hover:bg-[var(--desk-hover)] hover:text-ember-500"
                  aria-label="Удалить сообщение"
                  @click="openDeleteDialog(msg)"
                >
                  <Trash2 class="size-3.5" />
                </button>
              </div>
              <p
                v-if="msg.text"
                class="whitespace-pre-wrap text-sm leading-relaxed"
              >{{ msg.text }}</p>
              <div
                v-if="msg.images?.length"
                class="mt-2 flex flex-wrap gap-2"
              >
                <button
                  v-for="(img, idx) in msg.images"
                  :key="idx"
                  type="button"
                  class="block overflow-hidden rounded-xl ring-1 ring-[var(--desk-line)]"
                  :aria-label="msg.images.length > 1 ? `Открыть фото ${idx + 1} из ${msg.images.length}` : 'Открыть фото'"
                  @click="openLightbox(msg.images, idx)"
                >
                  <img
                    :src="imageSrc(img)"
                    alt=""
                    class="max-h-48 max-w-[12rem] object-cover"
                  >
                </button>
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
              <button
                type="button"
                class="block h-full w-full"
                aria-label="Открыть фото"
                @click="openLightbox(photos.map(x => x.previewUrl), photos.findIndex(x => x.id === p.id))"
              >
                <img
                  :src="p.previewUrl"
                  alt=""
                  class="h-full w-full object-cover"
                >
              </button>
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

    <dialog
      ref="lightboxDialog"
      class="site-chat-lightbox"
      closedby="any"
      aria-label="Просмотр фото"
      @click="onLightboxDialogClick"
      @close="onLightboxClose"
    >
      <div class="relative">
        <img
          v-if="lightboxSrc"
          :src="lightboxSrc"
          alt="Фото из чата"
          class="block max-h-[92dvh] max-w-[96vw] object-contain"
        >
        <button
          type="button"
          class="absolute right-2 top-2 grid size-10 place-items-center rounded-full bg-black/60 text-white"
          aria-label="Закрыть"
          autofocus
          @click="closeLightbox"
        >
          <X class="size-5" />
        </button>
        <button
          v-if="lightboxHasMany"
          type="button"
          class="absolute left-2 top-1/2 grid size-10 -translate-y-1/2 place-items-center rounded-full bg-black/60 text-white"
          aria-label="Предыдущее фото"
          @click="lightboxPrev"
        >
          <ChevronLeft class="size-5" />
        </button>
        <button
          v-if="lightboxHasMany"
          type="button"
          class="absolute right-2 top-1/2 grid size-10 -translate-y-1/2 place-items-center rounded-full bg-black/60 text-white"
          aria-label="Следующее фото"
          @click="lightboxNext"
        >
          <ChevronRight class="size-5" />
        </button>
        <p
          v-if="lightboxHasMany"
          class="absolute bottom-2 left-1/2 -translate-x-1/2 rounded-full bg-black/60 px-2 py-0.5 text-xs text-white"
        >
          {{ lightboxIndex + 1 }} / {{ lightboxImages.length }}
        </p>
      </div>
    </dialog>

    <dialog
      ref="deleteDialog"
      class="site-chat-delete"
      closedby="any"
      aria-labelledby="site-chat-delete-title"
      @click="onDeleteDialogClick"
      @close="onDeleteDialogClose"
    >
      <form
        class="desk-surface w-[min(92vw,24rem)] p-5"
        @submit.prevent="confirmDelete"
      >
        <h2
          id="site-chat-delete-title"
          class="font-display mb-3 text-lg font-semibold"
        >
          Удалить сообщение?
        </h2>
        <label class="mb-5 flex min-h-11 cursor-pointer items-center gap-3 text-sm">
          <input
            v-model="deleteForAll"
            class="site-chat-delete-check"
            type="checkbox"
            :disabled="deleting"
          >
          <span>Удалить для всех участников чата</span>
        </label>
        <div class="flex justify-end gap-2">
          <button
            type="button"
            class="btn btn-ghost"
            :disabled="deleting"
            autofocus
            @click="closeDeleteDialog"
          >
            Назад
          </button>
          <button
            type="submit"
            class="btn btn-danger"
            :disabled="deleting"
          >
            {{ deleting ? 'Удаляю…' : 'Удалить' }}
          </button>
        </div>
      </form>
    </dialog>
  </PageShell>
</template>

<style scoped>
.site-chat-composer {
  padding-bottom: max(0.75rem, env(safe-area-inset-bottom, 0px));
}

.site-chat-lightbox {
  width: max-content;
  max-width: 96vw;
  max-height: 92dvh;
  margin: auto;
  border: 0;
  padding: 0;
  overflow: hidden;
  background: transparent;
  color: var(--desk-ink);
}

.site-chat-lightbox[open] {
  display: grid;
}

.site-chat-lightbox::backdrop {
  background: color-mix(in oklab, black 82%, transparent);
  overflow: hidden;
  overscroll-behavior: contain;
}

.site-chat-lightbox:modal {
  overscroll-behavior: contain;
}

.site-chat-delete {
  margin: auto;
  border: 0;
  padding: 0;
  background: transparent;
  color: var(--desk-ink);
}

.site-chat-delete[open] {
  display: grid;
}

.site-chat-delete::backdrop {
  background: var(--desk-overlay);
  overflow: hidden;
  overscroll-behavior: contain;
}

.site-chat-delete:modal {
  overscroll-behavior: contain;
}

.site-chat-delete-check {
  accent-color: var(--color-moss-500);
  inline-size: 1.15em;
  aspect-ratio: 1;
  margin: 0;
  cursor: pointer;
}
</style>
