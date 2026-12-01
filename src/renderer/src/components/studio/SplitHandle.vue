<script setup lang="ts">
import { onBeforeUnmount } from 'vue'

/** `x` splits left and right (drag along the x axis), `y` splits top and bottom */
const props = defineProps<{ direction: 'x' | 'y' }>()
const emit = defineEmits<{
  /** pixels the pointer moved since the last event, along the handle's axis */
  drag: [delta: number]
  /** double click: back to the default size */
  reset: []
}>()

let last: number | null = null

function position(event: PointerEvent): number {
  return props.direction === 'x' ? event.clientX : event.clientY
}

function lockPage(dragging: boolean): void {
  document.body.style.cursor = dragging ? (props.direction === 'x' ? 'col-resize' : 'row-resize') : ''
  document.body.style.userSelect = dragging ? 'none' : ''
}

function start(event: PointerEvent): void {
  last = position(event)
  ;(event.currentTarget as HTMLElement).setPointerCapture(event.pointerId)
  lockPage(true)
}

function move(event: PointerEvent): void {
  if (last === null) return
  const now = position(event)
  const delta = now - last
  if (delta === 0) return
  last = now
  emit('drag', delta)
}

function end(event: PointerEvent): void {
  if (last === null) return
  last = null
  const target = event.currentTarget as HTMLElement
  if (target.hasPointerCapture(event.pointerId)) target.releasePointerCapture(event.pointerId)
  lockPage(false)
}

onBeforeUnmount(() => {
  // a panel can be hidden while its handle is being dragged
  if (last !== null) lockPage(false)
})
</script>

<template>
  <div
    class="group relative z-10 shrink-0 touch-none"
    :class="direction === 'x' ? 'w-1 cursor-col-resize' : 'h-1 cursor-row-resize'"
    role="separator"
    :aria-orientation="direction === 'x' ? 'vertical' : 'horizontal'"
    @pointerdown.prevent="start"
    @pointermove="move"
    @pointerup="end"
    @pointercancel="end"
    @dblclick="emit('reset')"
  >
    <div class="absolute inset-0 transition-colors group-hover:bg-primary/40 group-active:bg-primary/60"></div>
  </div>
</template>
