<script setup lang="ts">
import { onMounted } from 'vue'
import { Bell, BellOff } from 'lucide-vue-next'
import { usePushNotifications } from '@/composables/usePushNotifications'

withDefaults(defineProps<{
  prominent?: boolean
}>(), {
  prominent: false
})

const { visible, enabled, busy, error, iosNeedsHomeScreen, init, toggle } = usePushNotifications()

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
      class="btn btn-sm"
      :class="prominent ? 'btn-outline' : 'btn-ghost'"
      :disabled="busy"
      :aria-pressed="enabled"
      :aria-label="iosNeedsHomeScreen && !enabled
        ? 'Пуш на iPhone после установки на экран Домой'
        : (enabled ? 'Выключить уведомления' : 'Включить уведомления')"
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
      <span>{{ enabled ? 'Пуш вкл.' : 'Пуш' }}</span>
    </button>
    <p
      v-if="error"
      class="mt-1 w-full text-[11px] leading-snug text-red-400 sm:absolute sm:top-full sm:right-0 sm:mt-1 sm:w-56"
    >
      {{ error }}
    </p>
  </div>
</template>
