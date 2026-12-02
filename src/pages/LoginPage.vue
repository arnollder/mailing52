<script setup lang="ts">
import { ref } from 'vue'
import { useRouter } from 'vue-router'
import { useAuth } from '@/composables/useAuth'

const router = useRouter()
const { login } = useAuth()
const tokenInput = ref('')
const error = ref('')
const busy = ref(false)

async function onSubmit() {
  error.value = ''
  busy.value = true
  try {
    const me = await login(tokenInput.value)
    await router.replace(me.role === 'operator' ? '/' : '/flyers')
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
      <h1 class="font-display mb-2 text-2xl font-semibold">
        Вход в рассылку
      </h1>
      <p class="mb-5 text-sm text-[var(--desk-muted)]">
        Токен группы или комитета. Без паролей — один секрет на орг-цию.
      </p>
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
