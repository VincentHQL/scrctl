<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import type { ControlEvent, StreamEvent, StreamPacket } from '@shared/types'
import { H264Decoder } from '@/services/h264'
import { openStream, streamOptionsFor, type StreamHandle } from '@/services/streams'
import { useSettingsStore } from '@/stores/settings'

const props = defineProps<{ serial: string }>()

const { t } = useI18n()
const settings = useSettingsStore()
const canvas = ref<HTMLCanvasElement | null>(null)
const status = ref<'connecting' | 'live' | 'error'>('connecting')
const message = ref('')
const deviceName = ref('')

let handle: StreamHandle | null = null
let decoder: H264Decoder | null = null
let lastMove = 0

// frame rate overlay: frames painted during the last full second
const fps = ref(0)
let fpsFrames = 0
let fpsTimer: ReturnType<typeof setInterval> | null = null

/**
 * The window matches the picture to within a few pixels (rounding), so the canvas fills the area with no
 * gap at all. With a bigger difference the picture keeps its ratio and is letterboxed instead.
 */
const tight = ref(false)

function updateTight(): void {
  const el = canvas.value
  const area = el?.parentElement
  if (!el || !area || !el.width || !el.height || !area.clientHeight) {
    tight.value = false
    return
  }
  tight.value = Math.abs(area.clientWidth - (area.clientHeight * el.width) / el.height) <= 3
}

/** true once the main process enforces the ratio natively while the window is dragged */
let aspectLocked = false
let settled: { w: number; h: number } | null = null
let snapTimer: ReturnType<typeof setTimeout> | null = null

/** Lock manual resizing to the device's aspect ratio; the button bar is not part of the picture. */
async function lockAspect(el: HTMLCanvasElement): Promise<void> {
  const area = el.parentElement
  if (!area || !el.width || !el.height) return
  try {
    await window.scrctl.windows.setAspectRatio(el.width / el.height, window.innerHeight - area.clientHeight)
    aspectLocked = true
  } catch {
    // older main process / platform without support: fall back to snapping after the drag
    aspectLocked = false
  }
}

/** Fallback: after a manual resize, snap the window back to the picture's ratio along the dragged edge. */
function snapToAspect(): void {
  const el = canvas.value
  const area = el?.parentElement
  if (aspectLocked || !el || !area || !el.width || !el.height) return
  const w = window.innerWidth
  const h = window.innerHeight
  if (!settled) {
    settled = { w, h }
    return
  }
  const bar = h - area.clientHeight
  const ratio = el.width / el.height
  const byWidth = Math.abs(w - settled.w) >= Math.abs(h - settled.h)
  const targetW = byWidth ? w : Math.round((h - bar) * ratio)
  const targetH = byWidth ? Math.round(w / ratio) + bar : h
  if (Math.abs(targetW - w) > 1 || Math.abs(targetH - h) > 1) {
    window.resizeTo(window.outerWidth + (targetW - w), window.outerHeight + (targetH - h))
  }
  settled = { w: targetW, h: targetH }
}

function onWindowResize(): void {
  updateTight()
  if (aspectLocked) return
  if (snapTimer) clearTimeout(snapTimer)
  snapTimer = setTimeout(snapToAspect, 150)
}

/** Resize the window so the video area has the device's aspect ratio (landscape devices need a wide window). */
function fitWindow(el: HTMLCanvasElement): void {
  const area = el.parentElement
  if (!area) return
  const barHeight = window.innerHeight - area.clientHeight
  let scale = Math.min(960 / el.width, 720 / el.height, 1)
  // enforce the minimum width by scaling both sides, otherwise the extra width shows up as black bars
  if (el.width * scale < 320) scale = 320 / el.width
  const width = Math.round(el.width * scale)
  const height = Math.round(el.height * scale)
  window.resizeTo(
    window.outerWidth + (width - window.innerWidth),
    window.outerHeight + (height + barHeight - window.innerHeight)
  )
}

function draw(frame: VideoFrame): void {
  const el = canvas.value
  if (el) {
    if (el.width !== frame.displayWidth || el.height !== frame.displayHeight) {
      const landscapeChanged = el.width > el.height !== frame.displayWidth > frame.displayHeight
      el.width = frame.displayWidth
      el.height = frame.displayHeight
      // the new ratio has to be in place before the window is resized to it
      settled = null
      // decided now: `status` is already 'live' by the time the lock has been applied
      const needFit = status.value !== 'live' || landscapeChanged
      void lockAspect(el).then(() => {
        if (needFit) fitWindow(el)
        // measured after the window has been resized and laid out
        requestAnimationFrame(updateTight)
      })
    }
    el.getContext('2d')?.drawImage(frame, 0, 0)
    if (status.value !== 'live') status.value = 'live'
    fpsFrames++
  }
  frame.close()
}

function onPacket(p: StreamPacket): void {
  decoder?.push(p.kind, p.pts, p.data)
}

function onEvent(e: StreamEvent): void {
  if (e.type === 'started') {
    deviceName.value = e.name
    document.title = `${e.name} (${props.serial})`
  } else if (e.type === 'error') {
    status.value = 'error'
    message.value = e.message
  } else if (e.type === 'stopped') {
    if (status.value !== 'error') {
      status.value = 'error'
      message.value = e.reason ?? t('popout.disconnected')
    }
  }
}

function connect(): void {
  handle?.close()
  decoder?.close()
  status.value = 'connecting'
  message.value = ''
  // the pop-out window shows the real picture: the GPU decoder unless the settings say otherwise
  decoder = new H264Decoder({ hardware: settings.settings.hardwareDecode, onFrame: draw })
  handle = openStream(props.serial, 'full', { onPacket, onEvent })
}

// the parameters of this device changed (its own, or the defaults it follows): reconnect with them
watch(() => JSON.stringify(streamOptionsFor('full', props.serial)), connect)

onMounted(() => {
  document.title = props.serial
  window.addEventListener('resize', onWindowResize)
  window.addEventListener('resize', onBallResize)
  wakeBall()
  fpsTimer = setInterval(() => {
    fps.value = fpsFrames
    fpsFrames = 0
  }, 1000)
  connect()
})

onBeforeUnmount(() => {
  window.removeEventListener('resize', onWindowResize)
  window.removeEventListener('resize', onBallResize)
  if (idleTimer) clearTimeout(idleTimer)
  if (fpsTimer) clearInterval(fpsTimer)
  if (snapTimer) clearTimeout(snapTimer)
  handle?.close()
  decoder?.close()
})

// --- input -----------------------------------------------------------------------------------
function normalized(e: PointerEvent): { x: number; y: number } | null {
  const el = canvas.value
  if (!el) return null
  const rect = el.getBoundingClientRect()
  if (!rect.width || !rect.height) return null
  return {
    x: Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width)),
    y: Math.min(1, Math.max(0, (e.clientY - rect.top) / rect.height))
  }
}

function touch(action: 'down' | 'move' | 'up', e: PointerEvent): void {
  const p = normalized(e)
  if (p) handle?.send({ type: 'touch', action, ...p }, true)
}

function onPointerDown(e: PointerEvent): void {
  if (e.button !== 0) return
  ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
  touch('down', e)
}

function onPointerMove(e: PointerEvent): void {
  if (!(e.buttons & 1)) return
  const now = performance.now()
  if (now - lastMove < 16) return
  lastMove = now
  touch('move', e)
}

function onPointerUp(e: PointerEvent): void {
  if (e.button !== 0) return
  touch('up', e)
}

function key(name: Extract<ControlEvent, { type: 'key' }>['key']): void {
  handle?.send({ type: 'key', key: name }, true)
}

function onPaste(e: ClipboardEvent): void {
  const text = e.clipboardData?.getData('text')
  if (text) handle?.send({ type: 'text', text }, true)
}

// --- floating ball (iOS AssistiveTouch style) --------------------------------------------------
const BALL = 44
const MARGIN = 6

const root = ref<HTMLElement | null>(null)
const menuOpen = ref(false)
const idle = ref(false)
/** resting place: the ball sticks to the left/right edge, `y` is a 0..1 fraction of the free height */
const dock = ref<{ side: 'left' | 'right'; y: number }>({ side: 'right', y: 0.72 })
/** pixel position while the ball is being dragged */
const dragPos = ref<{ x: number; y: number } | null>(null)
/** bumped on window resize so the ball position is recomputed */
const resized = ref(0)
let drag: { dx: number; dy: number; sx: number; sy: number; moved: boolean } | null = null
let idleTimer: ReturnType<typeof setTimeout> | null = null

const ballStyle = computed(() => {
  void resized.value
  const el = root.value
  const w = el?.clientWidth ?? 0
  const h = el?.clientHeight ?? 0
  const pos = dragPos.value
  const x = pos ? pos.x : dock.value.side === 'left' ? MARGIN : w - BALL - MARGIN
  const y = pos ? pos.y : Math.round(dock.value.y * Math.max(0, h - BALL))
  return { transform: `translate(${x}px, ${y}px)`, width: `${BALL}px`, height: `${BALL}px` }
})

function onBallResize(): void {
  resized.value++
}

function wakeBall(): void {
  idle.value = false
  if (idleTimer) clearTimeout(idleTimer)
  idleTimer = setTimeout(() => {
    if (!menuOpen.value && !drag) idle.value = true
  }, 3000)
}

function onBallDown(e: PointerEvent): void {
  if (e.button !== 0 || !root.value) return
  const rect = root.value.getBoundingClientRect()
  const x = e.clientX - rect.left
  const y = e.clientY - rect.top
  const current = (e.currentTarget as HTMLElement).getBoundingClientRect()
  drag = { dx: x - (current.left - rect.left), dy: y - (current.top - rect.top), sx: x, sy: y, moved: false }
  ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
  wakeBall()
}

function onBallMove(e: PointerEvent): void {
  if (!drag || !root.value) return
  const rect = root.value.getBoundingClientRect()
  const x = e.clientX - rect.left
  const y = e.clientY - rect.top
  if (!drag.moved && Math.hypot(x - drag.sx, y - drag.sy) < 4) return
  drag.moved = true
  menuOpen.value = false
  dragPos.value = {
    x: Math.min(rect.width - BALL, Math.max(0, x - drag.dx)),
    y: Math.min(rect.height - BALL, Math.max(0, y - drag.dy))
  }
}

function onBallUp(): void {
  const d = drag
  drag = null
  if (!d) return
  if (d.moved && dragPos.value && root.value) {
    const { x, y } = dragPos.value
    const free = Math.max(1, root.value.clientHeight - BALL)
    dock.value = { side: x + BALL / 2 < root.value.clientWidth / 2 ? 'left' : 'right', y: Math.min(1, y / free) }
    dragPos.value = null
  } else {
    menuOpen.value = !menuOpen.value
  }
  wakeBall()
}

function press(name: Extract<ControlEvent, { type: 'key' }>['key']): void {
  key(name)
  if (name === 'home' || name === 'back' || name === 'appSwitch') menuOpen.value = false
}

const buttons = computed<{ key: Extract<ControlEvent, { type: 'key' }>['key']; icon: string; title: string }[]>(() => [
  { key: 'back', icon: 'arrow_back', title: t('popout.back') },
  { key: 'home', icon: 'radio_button_unchecked', title: t('popout.home') },
  { key: 'appSwitch', icon: 'crop_square', title: t('popout.recents') },
  { key: 'volumeUp', icon: 'volume_up', title: t('popout.volumeUp') },
  { key: 'volumeDown', icon: 'volume_down', title: t('popout.volumeDown') },
  { key: 'power', icon: 'power_settings_new', title: t('popout.power') }
])
</script>

<template>
  <div
    ref="root"
    class="surface-dark relative flex h-full flex-col overflow-hidden bg-black"
    tabindex="0"
    @paste="onPaste"
    @pointermove="wakeBall"
  >
    <div class="relative flex min-h-0 flex-1 items-center justify-center">
      <canvas
        ref="canvas"
        class="touch-none select-none"
        :class="[tight ? 'h-full w-full' : 'max-h-full max-w-full', { invisible: status !== 'live' }]"
        @pointerdown="onPointerDown"
        @pointermove="onPointerMove"
        @pointerup="onPointerUp"
        @pointercancel="onPointerUp"
        @contextmenu.prevent="key('back')"
      ></canvas>

      <span
        v-if="settings.settings.showFps && status === 'live'"
        class="pointer-events-none absolute top-1.5 right-2 rounded bg-black/60 px-1.5 py-0.5 font-mono text-[10px] text-emerald-400"
        >{{ fps }} FPS</span
      >

      <div
        v-if="status !== 'live'"
        class="absolute inset-0 flex flex-col items-center justify-center gap-3 text-slate-400"
      >
        <span class="material-symbols-outlined text-5xl text-slate-600">{{
          status === 'error' ? 'cloud_off' : 'smartphone'
        }}</span>
        <p v-if="status === 'connecting'" class="text-sm">{{ t('popout.connecting', { serial }) }}</p>
        <template v-else>
          <p class="max-w-xs px-4 text-center text-xs text-red-400">{{ message }}</p>
          <button
            class="rounded-md bg-primary px-4 py-1.5 text-xs font-bold text-white hover:bg-blue-700"
            @click="connect"
          >
            {{ t('popout.reconnect') }}
          </button>
        </template>
      </div>
    </div>

    <!-- iOS AssistiveTouch style floating ball: drag to move (snaps to an edge), click to open the menu -->
    <div v-if="menuOpen" class="absolute inset-0 z-10 bg-black/30" @pointerdown="menuOpen = false"></div>
    <Transition name="pop">
      <div
        v-if="menuOpen"
        class="absolute left-1/2 top-1/2 z-20 grid w-56 -translate-x-1/2 -translate-y-1/2 grid-cols-3 gap-1 rounded-3xl bg-[#1c1f2a]/90 p-3 shadow-2xl backdrop-blur-xl"
      >
        <button
          v-for="b in buttons"
          :key="b.key"
          class="flex flex-col items-center gap-1 rounded-2xl py-2 text-slate-200 transition-colors hover:bg-white/10 active:bg-white/20"
          @click="press(b.key)"
        >
          <span class="material-symbols-outlined text-2xl">{{ b.icon }}</span>
          <span class="text-[10px] text-slate-400">{{ b.title }}</span>
        </button>
      </div>
    </Transition>
    <div
      class="absolute left-0 top-0 z-30 touch-none select-none"
      :class="dragPos ? '' : 'transition-transform duration-200 ease-out'"
      :style="ballStyle"
      @pointerdown="onBallDown"
      @pointermove="onBallMove"
      @pointerup="onBallUp"
      @pointercancel="onBallUp"
    >
      <div
        class="flex h-full w-full items-center justify-center rounded-full bg-[#2a2d3a]/80 shadow-lg ring-1 ring-white/20 backdrop-blur-md transition-opacity duration-300"
        :class="idle && !menuOpen ? 'opacity-40' : 'opacity-100'"
      >
        <div class="flex h-7 w-7 items-center justify-center rounded-full bg-white/25">
          <div class="h-4 w-4 rounded-full bg-white/80"></div>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.pop-enter-active,
.pop-leave-active {
  transition:
    opacity 0.15s ease,
    transform 0.15s ease;
}
.pop-enter-from,
.pop-leave-to {
  opacity: 0;
  transform: translate(-50%, -50%) scale(0.9);
}
</style>
