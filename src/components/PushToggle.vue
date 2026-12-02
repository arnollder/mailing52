<script setup lang="ts">
import { onMounted } from 'vue'
import { Bell, BellOff } from 'lucide-vue-next'
import { usePushNotifications } from '@/composables/usePushNotifications'

const { visible, enabled, busy, error, init, toggle } = usePushNotifications()

onMounted(() => {
  init()
})
</script>

<template>
  <div
    v-if="visible"
    class="relative"
  >
    <button
      type="button"
      class="btn btn-ghost btn-sm"
      :disabled="busy"
      :aria-pressed="enabled"
      :aria-label="enabled ? 'Выключить уведомления' : 'Включить уведомления'"
      @click="toggle"
    >
      <Bell
        v-if="enabled"
        class="size-3.5 text-moss-400"
      />
      <BellOff
        v-else
        class="size-3.5"
      />
      <span class="hidden sm:inline">{{ enabled ? 'Пуш вкл.' : 'Пуш' }}</span>
    </button>
    <p
      v-if="error"
      class="absolute top-full right-0 z-20 mt-1 w-48 text-[11px] text-red-400"
    >
      {{ error }}
    </p>
  </div>
</template>
