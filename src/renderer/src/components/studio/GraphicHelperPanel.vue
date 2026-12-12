<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useDevicesStore } from '@/stores/devices'
import { scriptError, useScriptsStore } from '@/stores/scripts'
import { useUiStore } from '@/stores/ui'
import {
  buildGraphicCode,
  colorFromRgba,
  type GraphicCodeMode,
  type GraphicPoint,
  type GraphicRegion
} from '@/components/studio/graphicCode'

const { t } = useI18n()
const scripts = useScriptsStore()
const devices = useDevicesStore()
const ui = useUiStore()

const capturing = ref(false)
const points = ref<GraphicPoint[]>([])
const mode = ref<GraphicCodeMode>('findMultiColors')
const region = ref<GraphicRegion | null>(null)
const hover = ref<{ x: number; y: number; color: string } | null>(null)
const copied = ref(false)
let copiedTimer: ReturnType<typeof setTimeout> | null = null

const fileInput = ref<HTMLInputElement | null>(null)
const viewport = ref<HTMLElement | null>(null)
const display = ref<HTMLCanvasElement | null>(null)
const magnifier = ref<HTMLCanvasElement | null>(null)

/** full-resolution pixel source for sampling */
let source: HTMLCanvasElement | null = null
let sourceCtx: CanvasRenderingContext2D | null = null
let imageW = 0
let imageH = 0
const ready = ref(false)

const scale = ref(1)
const offsetX = ref(0)
const offsetY = ref(0)
const tool = ref<'pick' | 'pan' | 'region'>('pick')

let dragging = false
let dragMoved = false
let dragStartX = 0
let dragStartY = 0
let panOriginX = 0
let panOriginY = 0
let regionStart: { x: number; y: number } | null = null
let regionDraft: GraphicRegion | null = null

const selected = computed(() => devices.list.find((d) => d.serial === scripts.deviceSerial) ?? null)
const canCapture = computed(() => selected.value?.state === 'online' && !capturing.value)

const code = computed(() => buildGraphicCode(mode.value, points.value, region.value))

const MAG = 11
const MAG_CELL = 8

function notifyError(error: unknown): void {
  ui.notify(scriptError(error), 'error')
}

function fitToView(): void {
  const el = viewport.value
  if (!el || !ready.value) return
  const pad = 8
  const sw = Math.max(el.clientWidth - pad * 2, 1)
  const sh = Math.max(el.clientHeight - pad * 2, 1)
  scale.value = Math.min(sw / imageW, sh / imageH, 1)
  offsetX.value = (el.clientWidth - imageW * scale.value) / 2
  offsetY.value = (el.clientHeight - imageH * scale.value) / 2
  paint()
}

function paint(): void {
  const canvas = display.value
  const el = viewport.value
  if (!canvas || !el || !source) return
  const dpr = window.devicePixelRatio || 1
  const w = el.clientWidth
  const h = el.clientHeight
  if (canvas.width !== Math.floor(w * dpr) || canvas.height !== Math.floor(h * dpr)) {
    canvas.width = Math.floor(w * dpr)
    canvas.height = Math.floor(h * dpr)
    canvas.style.width = `${w}px`
    canvas.style.height = `${h}px`
  }
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
  ctx.clearRect(0, 0, w, h)
  ctx.imageSmoothingEnabled = scale.value < 1
  ctx.drawImage(source, offsetX.value, offsetY.value, imageW * scale.value, imageH * scale.value)

  const activeRegion = regionDraft ?? region.value
  if (activeRegion) {
    const rx = offsetX.value + activeRegion.x1 * scale.value
    const ry = offsetY.value + activeRegion.y1 * scale.value
    const rw = (activeRegion.x2 - activeRegion.x1) * scale.value
    const rh = (activeRegion.y2 - activeRegion.y1) * scale.value
    ctx.strokeStyle = 'rgba(59, 130, 246, 0.9)'
    ctx.lineWidth = 1
    ctx.setLineDash([4, 3])
    ctx.strokeRect(rx, ry, rw, rh)
    ctx.setLineDash([])
    ctx.fillStyle = 'rgba(59, 130, 246, 0.12)'
    ctx.fillRect(rx, ry, rw, rh)
  }

  for (let i = 0; i < points.value.length; i++) {
    const p = points.value[i]
    const cx = offsetX.value + (p.x + 0.5) * scale.value
    const cy = offsetY.value + (p.y + 0.5) * scale.value
    ctx.beginPath()
    ctx.arc(cx, cy, Math.max(3, 4 * Math.min(scale.value, 2)), 0, Math.PI * 2)
    ctx.fillStyle = p.color
    ctx.fill()
    ctx.strokeStyle = i === 0 ? '#60a5fa' : '#f8fafc'
    ctx.lineWidth = 1.5
    ctx.stroke()
  }
}

function loadFromBitmap(bitmap: ImageBitmap): void {
  imageW = bitmap.width
  imageH = bitmap.height
  source = document.createElement('canvas')
  source.width = imageW
  source.height = imageH
  sourceCtx = source.getContext('2d', { willReadFrequently: true })
  if (!sourceCtx) return
  sourceCtx.drawImage(bitmap, 0, 0)
  bitmap.close()
  points.value = []
  region.value = null
  regionDraft = null
  hover.value = null
  ready.value = true
  void nextTick(() => fitToView())
}

async function loadFromBuffer(buffer: ArrayBuffer): Promise<void> {
  const blob = new Blob([buffer], { type: 'image/png' })
  const bitmap = await createImageBitmap(blob)
  loadFromBitmap(bitmap)
}

async function capture(): Promise<void> {
  if (!canCapture.value || !scripts.deviceSerial) {
    ui.notify(t('studio.title.needDevice'), 'error')
    return
  }
  capturing.value = true
  try {
    const buffer = await window.scrctl.devices.screenshot(scripts.deviceSerial)
    await loadFromBuffer(buffer)
  } catch (error) {
    notifyError(error)
  } finally {
    capturing.value = false
  }
}

function openFile(): void {
  fileInput.value?.click()
}

async function onFile(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file) return
  try {
    const buffer = await file.arrayBuffer()
    const blob = new Blob([buffer], { type: file.type || 'image/*' })
    const bitmap = await createImageBitmap(blob)
    loadFromBitmap(bitmap)
  } catch (error) {
    notifyError(error)
  }
}

function clientToImage(clientX: number, clientY: number): { x: number; y: number } | null {
  const el = viewport.value
  if (!el || !ready.value) return null
  const rect = el.getBoundingClientRect()
  const vx = clientX - rect.left
  const vy = clientY - rect.top
  const x = Math.floor((vx - offsetX.value) / scale.value)
  const y = Math.floor((vy - offsetY.value) / scale.value)
  if (x < 0 || y < 0 || x >= imageW || y >= imageH) return null
  return { x, y }
}

function sample(x: number, y: number): string | null {
  if (!sourceCtx) return null
  const data = sourceCtx.getImageData(x, y, 1, 1).data
  return colorFromRgba(data[0], data[1], data[2])
}

function paintMagnifier(ix: number, iy: number, clientX: number, clientY: number): void {
  const canvas = magnifier.value
  const el = viewport.value
  if (!canvas || !el || !sourceCtx) return
  const size = MAG * MAG_CELL
  if (canvas.width !== size) {
    canvas.width = size
    canvas.height = size
  }
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  ctx.imageSmoothingEnabled = false
  ctx.clearRect(0, 0, size, size)
  const half = Math.floor(MAG / 2)
  for (let dy = 0; dy < MAG; dy++) {
    for (let dx = 0; dx < MAG; dx++) {
      const sx = ix + dx - half
      const sy = iy + dy - half
      if (sx < 0 || sy < 0 || sx >= imageW || sy >= imageH) {
        ctx.fillStyle = '#0f172a'
      } else {
        const color = sample(sx, sy)
        ctx.fillStyle = color ?? '#0f172a'
      }
      ctx.fillRect(dx * MAG_CELL, dy * MAG_CELL, MAG_CELL, MAG_CELL)
    }
  }
  ctx.strokeStyle = 'rgba(255,255,255,0.35)'
  ctx.lineWidth = 1
  for (let i = 0; i <= MAG; i++) {
    ctx.beginPath()
    ctx.moveTo(i * MAG_CELL + 0.5, 0)
    ctx.lineTo(i * MAG_CELL + 0.5, size)
    ctx.stroke()
    ctx.beginPath()
    ctx.moveTo(0, i * MAG_CELL + 0.5)
    ctx.lineTo(size, i * MAG_CELL + 0.5)
    ctx.stroke()
  }
  ctx.strokeStyle = '#60a5fa'
  ctx.lineWidth = 2
  ctx.strokeRect(half * MAG_CELL + 0.5, half * MAG_CELL + 0.5, MAG_CELL - 1, MAG_CELL - 1)

  const rect = el.getBoundingClientRect()
  const left = clientX - rect.left + 16
  const top = clientY - rect.top + 16
  canvas.style.left = `${Math.min(left, el.clientWidth - size - 4)}px`
  canvas.style.top = `${Math.min(top, el.clientHeight - size - 4)}px`
  canvas.style.display = 'block'
}

function hideMagnifier(): void {
  const canvas = magnifier.value
  if (canvas) canvas.style.display = 'none'
  hover.value = null
}

function onPointerDown(event: PointerEvent): void {
  if (!ready.value || event.button !== 0) return
  const canvas = display.value
  if (!canvas) return
  canvas.setPointerCapture(event.pointerId)
  dragging = true
  dragMoved = false
  dragStartX = event.clientX
  dragStartY = event.clientY
  panOriginX = offsetX.value
  panOriginY = offsetY.value

  if (tool.value === 'region') {
    const pos = clientToImage(event.clientX, event.clientY)
    regionStart = pos
    regionDraft = pos ? { x1: pos.x, y1: pos.y, x2: pos.x + 1, y2: pos.y + 1 } : null
    paint()
  }
}

function onPointerMove(event: PointerEvent): void {
  if (!ready.value) return
  const pos = clientToImage(event.clientX, event.clientY)
  if (pos) {
    const color = sample(pos.x, pos.y)
    if (color) {
      hover.value = { x: pos.x, y: pos.y, color }
      paintMagnifier(pos.x, pos.y, event.clientX, event.clientY)
    }
  } else {
    hideMagnifier()
  }

  if (!dragging) return
  const dx = event.clientX - dragStartX
  const dy = event.clientY - dragStartY
  if (Math.abs(dx) > 2 || Math.abs(dy) > 2) dragMoved = true

  if (tool.value === 'region' && regionStart) {
    if (!pos) return
    regionDraft = {
      x1: Math.min(regionStart.x, pos.x),
      y1: Math.min(regionStart.y, pos.y),
      x2: Math.max(regionStart.x, pos.x) + 1,
      y2: Math.max(regionStart.y, pos.y) + 1
    }
    paint()
    return
  }

  if (tool.value === 'pan' || event.altKey) {
    offsetX.value = panOriginX + dx
    offsetY.value = panOriginY + dy
    paint()
  }
}

function onPointerUp(event: PointerEvent): void {
  if (!dragging) return
  dragging = false
  const canvas = display.value
  canvas?.releasePointerCapture(event.pointerId)

  if (tool.value === 'region') {
    if (regionDraft && regionDraft.x2 - regionDraft.x1 > 1 && regionDraft.y2 - regionDraft.y1 > 1) {
      region.value = regionDraft
    }
    regionDraft = null
    regionStart = null
    paint()
    return
  }

  if (tool.value === 'pan' || event.altKey) return
  if (dragMoved) return

  const pos = clientToImage(event.clientX, event.clientY)
  if (!pos) return
  const color = sample(pos.x, pos.y)
  if (!color) return
  points.value = [...points.value, { x: pos.x, y: pos.y, color }]
  paint()
}

function onPointerLeave(): void {
  if (!dragging) hideMagnifier()
}

function onWheel(event: WheelEvent): void {
  if (!ready.value || !viewport.value) return
  event.preventDefault()
  const el = viewport.value
  const rect = el.getBoundingClientRect()
  const mx = event.clientX - rect.left
  const my = event.clientY - rect.top
  const before = scale.value
  const factor = event.deltaY < 0 ? 1.12 : 1 / 1.12
  const next = Math.min(16, Math.max(0.05, before * factor))
  const ix = (mx - offsetX.value) / before
  const iy = (my - offsetY.value) / before
  scale.value = next
  offsetX.value = mx - ix * next
  offsetY.value = my - iy * next
  paint()
}

function clearPoints(): void {
  points.value = []
  paint()
}

function removePoint(index: number): void {
  points.value = points.value.filter((_, i) => i !== index)
  paint()
}

function clearRegion(): void {
  region.value = null
  paint()
}

async function copyCode(): Promise<void> {
  if (!code.value) return
  try {
    await navigator.clipboard.writeText(code.value)
    copied.value = true
    if (copiedTimer) clearTimeout(copiedTimer)
    copiedTimer = setTimeout(() => {
      copied.value = false
    }, 1500)
  } catch {
    ui.notify(t('studio.graphic.copyFailed'), 'error')
  }
}

const toolButton =
  'rounded p-1 text-slate-400 transition-colors hover:bg-white/10 hover:text-white disabled:opacity-40'
const toolActive = 'bg-primary/20 text-blue-300'

let resizeObserver: ResizeObserver | null = null

onMounted(() => {
  const el = viewport.value
  if (!el) return
  resizeObserver = new ResizeObserver(() => {
    if (ready.value) paint()
  })
  resizeObserver.observe(el)
})

onUnmounted(() => {
  resizeObserver?.disconnect()
  if (copiedTimer) clearTimeout(copiedTimer)
})

watch(tool, () => {
  regionStart = null
  regionDraft = null
})
</script>

<template>
  <aside class="flex min-w-0 flex-1 flex-col border-r border-white/5 bg-[#080B14]">
    <div class="flex h-9 shrink-0 items-center justify-between gap-2 px-3">
      <span class="text-[11px] font-bold tracking-wider text-slate-500 uppercase">{{ t('studio.graphic.title') }}</span>
      <span v-if="hover" class="truncate font-code text-[10px] text-slate-400">
        {{ hover.x }},{{ hover.y }}
        <span class="ml-1 inline-block h-2.5 w-2.5 rounded-sm border border-white/20 align-middle" :style="{ background: hover.color }"></span>
        {{ hover.color }}
      </span>
    </div>

    <div class="flex shrink-0 flex-wrap items-center gap-0.5 border-b border-white/5 px-2 pb-2">
      <button
        type="button"
        :class="[toolButton, capturing ? toolActive : '']"
        :disabled="!canCapture"
        :title="t('studio.graphic.capture')"
        @click="capture"
      >
        <span class="material-symbols-outlined text-[16px]" :class="capturing ? 'animate-spin' : ''">{{
          capturing ? 'progress_activity' : 'screenshot_region'
        }}</span>
      </button>
      <button type="button" :class="toolButton" :title="t('studio.graphic.openImage')" @click="openFile">
        <span class="material-symbols-outlined text-[16px]">folder_open</span>
      </button>
      <button type="button" :class="toolButton" :disabled="!ready" :title="t('studio.graphic.fit')" @click="fitToView">
        <span class="material-symbols-outlined text-[16px]">fit_screen</span>
      </button>
      <span class="mx-1 h-4 w-px bg-white/10"></span>
      <button
        type="button"
        :class="[toolButton, tool === 'pick' ? toolActive : '']"
        :title="t('studio.graphic.toolPick')"
        @click="tool = 'pick'"
      >
        <span class="material-symbols-outlined text-[16px]">colorize</span>
      </button>
      <button
        type="button"
        :class="[toolButton, tool === 'pan' ? toolActive : '']"
        :title="t('studio.graphic.toolPan')"
        @click="tool = 'pan'"
      >
        <span class="material-symbols-outlined text-[16px]">pan_tool</span>
      </button>
      <button
        type="button"
        :class="[toolButton, tool === 'region' ? toolActive : '']"
        :title="t('studio.graphic.toolRegion')"
        @click="tool = 'region'"
      >
        <span class="material-symbols-outlined text-[16px]">crop_free</span>
      </button>
      <button type="button" :class="toolButton" :disabled="!region" :title="t('studio.graphic.clearRegion')" @click="clearRegion">
        <span class="material-symbols-outlined text-[16px]">deselect</span>
      </button>
      <button type="button" :class="toolButton" :disabled="!points.length" :title="t('studio.graphic.clearPoints')" @click="clearPoints">
        <span class="material-symbols-outlined text-[16px]">delete_sweep</span>
      </button>
      <input ref="fileInput" type="file" accept="image/*" class="hidden" @change="onFile" />
    </div>

    <div
      ref="viewport"
      class="relative min-h-[160px] flex-1 overflow-hidden bg-[#05070d]"
      :class="tool === 'pan' ? 'cursor-grab' : tool === 'region' ? 'cursor-crosshair' : 'cursor-crosshair'"
      @pointerdown="onPointerDown"
      @pointermove="onPointerMove"
      @pointerup="onPointerUp"
      @pointercancel="onPointerUp"
      @pointerleave="onPointerLeave"
      @wheel="onWheel"
    >
      <canvas ref="display" class="absolute inset-0 h-full w-full touch-none"></canvas>
      <canvas
        ref="magnifier"
        class="pointer-events-none absolute z-10 hidden rounded border border-white/20 shadow-lg"
        style="display: none"
      ></canvas>
      <p
        v-if="!ready"
        class="pointer-events-none absolute inset-0 flex items-center justify-center px-4 text-center text-[11px] leading-relaxed text-slate-500"
      >
        {{ t('studio.graphic.empty') }}
      </p>
    </div>

    <div class="flex max-h-[28%] min-h-0 shrink-0 flex-col border-t border-white/5">
      <div class="flex h-7 shrink-0 items-center justify-between px-3">
        <span class="text-[10px] font-bold tracking-wider text-slate-500 uppercase">{{ t('studio.graphic.points') }}</span>
        <span class="font-code text-[10px] text-slate-500">{{ points.length }}</span>
      </div>
      <div class="custom-scrollbar min-h-0 flex-1 overflow-y-auto px-2 pb-2">
        <div v-if="!points.length" class="px-1 text-[11px] text-slate-600">{{ t('studio.graphic.noPoints') }}</div>
        <div
          v-for="(p, i) in points"
          :key="`${p.x},${p.y},${i}`"
          class="flex items-center gap-1.5 rounded px-1 py-0.5 text-[11px] hover:bg-white/5"
        >
          <span class="w-4 shrink-0 font-code text-slate-500">{{ i + 1 }}</span>
          <span class="h-3 w-3 shrink-0 rounded-sm border border-white/20" :style="{ background: p.color }"></span>
          <span class="min-w-0 flex-1 truncate font-code text-slate-300">{{ p.x }}, {{ p.y }} · {{ p.color }}</span>
          <button type="button" class="rounded p-0.5 text-slate-500 hover:text-white" :title="t('common.delete')" @click="removePoint(i)">
            <span class="material-symbols-outlined text-[14px]">close</span>
          </button>
        </div>
      </div>
    </div>

    <div class="flex shrink-0 flex-col gap-1.5 border-t border-white/5 p-2">
      <div class="flex items-center gap-1">
        <select
          v-model="mode"
          class="min-w-0 flex-1 rounded border border-white/10 bg-white/5 px-1.5 py-1 font-code text-[10px] text-slate-200 outline-none"
        >
          <option value="findMultiColors">{{ t('studio.graphic.modeFind') }}</option>
          <option value="detectsColor">{{ t('studio.graphic.modeDetect') }}</option>
          <option value="tap">{{ t('studio.graphic.modeTap') }}</option>
        </select>
        <button
          type="button"
          class="shrink-0 rounded border border-white/10 px-2 py-1 text-[10px] text-slate-300 hover:bg-white/10 disabled:opacity-40"
          :disabled="!code"
          @click="copyCode"
        >
          {{ copied ? t('studio.graphic.copied') : t('studio.graphic.copy') }}
        </button>
      </div>
      <pre
        class="surface-dark custom-scrollbar max-h-24 overflow-auto rounded border border-white/15 bg-[#0b0f1a] p-2 font-code text-[10px] leading-relaxed whitespace-pre-wrap text-slate-400"
        >{{ code || t('studio.graphic.codeHint') }}</pre
      >
    </div>
  </aside>
</template>
