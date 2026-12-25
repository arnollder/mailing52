<script setup lang="ts">
import { onMounted } from 'vue'
import { useRouter } from 'vue-router'
import AppLayout from './layouts/AppLayout.vue'
import ToastHost from './components/ToastHost.vue'
import { useAuth } from '@/composables/useAuth'

const router = useRouter()
const { bootstrap, bootstrapped, isAuthed, bootError, token, refreshMe } = useAuth()

async function retryBoot() {
  await refreshMe()
  if (!isAuthed.value && !token.value && router.currentRoute.value.name !== 'login') {
    await router.replace({ path: '/login', query: { next: router.currentRoute.value.fullPath } })
  }
}

onMounted(async () => {
  await bootstrap()
  if (!isAuthed.value && !token.value && router.currentRoute.value.name !== 'login') {
    await router.replace({ path: '/login', query: { next: router.currentRoute.value.fullPath } })
  }
})
</script>

<template>
  <template v-if="!bootstrapped">
    <div class="desk-shell grid min-h-svh place-items-center text-sm text-[var(--desk-muted)]">
      Загрузка…
    </div>
  </template>
  <template v-else-if="!isAuthed && token && bootError">
    <div class="desk-shell grid min-h-svh place-items-center gap-3 px-4 text-center text-sm text-[var(--desk-muted)]">
      <p>Нет связи с API: {{ bootError }}</p>
      <button
        type="button"
        class="btn btn-outline btn-sm"
        @click="retryBoot"
      >
        Повторить
      </button>
    </div>
    <ToastHost />
  </template>
  <template v-else-if="!isAuthed">
    <RouterView />
    <ToastHost />
  </template>
  <template v-else>
    <AppLayout>
      <RouterView />
    </AppLayout>
    <ToastHost />
  </template>
</template>
