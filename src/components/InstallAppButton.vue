<script setup lang="ts">
import { Download } from 'lucide-vue-next'
import { usePwaInstall } from '@/composables/usePwaInstall'

withDefaults(defineProps<{
  label?: string
}>(), {
  label: 'Установить'
})

const { visible, isIos, tipOpen, install, closeTip } = usePwaInstall()
</script>

<template>
  <div
    v-if="visible"
    class="relative inline-flex"
  >
    <button
      type="button"
      class="btn btn-outline btn-sm gap-1.5"
      :aria-label="label"
      @click="install"
    >
      <Download
        class="size-3.5 shrink-0"
        aria-hidden="true"
      />
      <span class="hidden sm:inline">{{ label }}</span>
    </button>

    <div
      v-if="tipOpen"
      class="fixed inset-x-3 top-[4.25rem] z-[60] mx-auto w-[min(18rem,calc(100vw-1.5rem))] rounded-xl border border-[var(--desk-line)] bg-[var(--desk-surface)] p-3 shadow-lg sm:absolute sm:inset-x-auto sm:top-[calc(100%+0.55rem)] sm:right-0 sm:mx-0 sm:w-[min(18rem,78vw)]"
      role="dialog"
      aria-label="Как установить приложение"
    >
      <p
        v-if="isIos"
        class="mb-2.5 text-sm leading-relaxed text-[var(--desk-muted)]"
      >
        Нажми
        <strong class="font-semibold text-[var(--desk-ink)]">Поделиться</strong>
        в Safari, затем
        <strong class="font-semibold text-[var(--desk-ink)]">«На экран „Домой“»</strong>.
      </p>
      <p
        v-else
        class="mb-2.5 text-sm leading-relaxed text-[var(--desk-muted)]"
      >
        Открой меню браузера и выбери
        <strong class="font-semibold text-[var(--desk-ink)]">«Установить приложение»</strong>
        или
        <strong class="font-semibold text-[var(--desk-ink)]">«Добавить на главный экран»</strong>.
      </p>
      <button
        type="button"
        class="btn btn-ghost btn-sm"
        @click="closeTip"
      >
        Понятно
      </button>
    </div>
  </div>
</template>
