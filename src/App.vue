<script setup lang="ts">
import { onMounted } from 'vue'
import { useRouter } from 'vue-router'
import AppLayout from './layouts/AppLayout.vue'
import ToastHost from './components/ToastHost.vue'
import { useAuth } from '@/composables/useAuth'

const router = useRouter()
const { bootstrap, bootstrapped, isAuthed } = useAuth()

onMounted(async () => {
  await bootstrap()
  if (!isAuthed.value && router.currentRoute.value.name !== 'login') {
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
