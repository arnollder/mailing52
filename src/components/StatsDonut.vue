<script setup lang="ts">
import { computed } from 'vue'

export type DonutSlice = {
  key: string
  label: string
  value: number
  color: string
}

const props = withDefaults(defineProps<{
  slices: DonutSlice[]
  center?: string
  caption?: string
}>(), {
  center: '',
  caption: ''
})

const size = 220
const stroke = 28
const radius = (size - stroke) / 2
const circ = 2 * Math.PI * radius

const total = computed(() =>
  props.slices.reduce((sum, slice) => sum + Math.max(0, slice.value), 0)
)

const rings = computed(() => {
  const sum = total.value
  if (sum <= 0) return []
  let offset = 0
  return props.slices
    .filter(slice => slice.value > 0)
    .map((slice) => {
      const len = (slice.value / sum) * circ
      const item = {
        ...slice,
        dash: `${len} ${circ - len}`,
        offset: -offset
      }
      offset += len
      return item
    })
})
</script>

<template>
  <div class="relative mx-auto grid size-[13.5rem] place-items-center">
    <svg
      class="absolute inset-0 size-full -rotate-90"
      viewBox="0 0 220 220"
      role="img"
      :aria-label="caption || 'круговая диаграмма'"
    >
      <circle
        cx="110"
        cy="110"
        :r="radius"
        fill="none"
        stroke="var(--desk-line)"
        :stroke-width="stroke"
      />
      <circle
        v-for="ring in rings"
        :key="ring.key"
        cx="110"
        cy="110"
        :r="radius"
        fill="none"
        :stroke="ring.color"
        :stroke-width="stroke"
        :stroke-dasharray="ring.dash"
        :stroke-dashoffset="ring.offset"
        stroke-linecap="butt"
      />
    </svg>
    <div class="relative z-10 flex flex-col items-center justify-center text-center">
      <p
        v-if="center"
        class="font-display text-2xl font-semibold tabular-nums"
      >
        {{ center }}
      </p>
      <p
        v-if="caption"
        class="mt-0.5 text-[11px] text-[var(--desk-muted)]"
      >
        {{ caption }}
      </p>
    </div>
  </div>
</template>
