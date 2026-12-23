<script setup lang="ts">
import { ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useAuth } from '@/composables/useAuth'

const router = useRouter()
const route = useRoute()
const { login, homePathFor } = useAuth()

function safeNext(raw: unknown) {
  const next = typeof raw === 'string' ? raw : ''
  if (!next.startsWith('/') || next.startsWith('//') || next.startsWith('/login')) return ''
  return next
}
const tokenInput = ref('')
const error = ref('')
const busy = ref(false)

async function onSubmit() {
  error.value = ''
  busy.value = true
  try {
    const me = await login(tokenInput.value)
    await router.replace(safeNext(route.query.next) || homePathFor(me))
  } catch (err) {
    error.value = err instanceof Error ? err.message : 'ошибка входа'
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <div class="desk-shell grid min-h-svh place-items-center p-4 text-[var(--desk-ink)]">
    <form
      class="desk-surface w-full max-w-md rounded-2xl p-6"
      @submit.prevent="onSubmit"
    >
      <p class="mb-1 text-[11px] font-semibold uppercase tracking-[0.14em] text-moss-400">
        Digital М52
      </p>
      <h1 class="font-display mb-5 text-2xl font-semibold">
        Вход в рассылку
      </h1>
      <label class="field mb-4">
        <span class="field-label">Токен</span>
        <input
          v-model="tokenInput"
          class="input"
          type="password"
          autocomplete="current-password"
          placeholder="m52_…"
          required
        >
      </label>
      <p
        v-if="error"
        class="mb-3 text-sm text-red-400"
      >
        {{ error }}
      </p>
      <button
        type="submit"
        class="btn btn-primary w-full"
        :disabled="busy"
      >
        {{ busy ? 'Проверяю…' : 'Войти' }}
      </button>
    </form>
  </div>
</template>
