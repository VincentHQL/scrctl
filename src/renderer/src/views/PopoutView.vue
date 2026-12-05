<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import type { ControlEvent, StreamEvent, StreamPacket } from '@shared/types'
import { H264Decoder } from '@/services/h264'
import { openStream, streamOptionsFor, type StreamHandle } from '@/services/streams'
import { useAppList } from '@/services/appList'
import { hasMore, placeholderLetter } from '@/services/appPaging'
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

// frame rate / latency overlay: frames painted during the last full second
const fps = ref(0)
const latencyMs = ref<number | null>(null)
let fpsFrames = 0
let fpsTimer: ReturnType<typeof setInterval> | null = null
/** deviceTimeUs ≈ clientWallUs + clockOffsetUs; null until the first TIME reply */
let clockOffsetUs: number | null = null
let latencyEma: number | null = null
const LATENCY_EMA_ALPHA = 0.25

const streamStatsLabel = computed(() => {
  const parts = [`${fps.value} FPS`]
  if (latencyMs.value != null) parts.push(`${latencyMs.value}ms`)
  return parts.join(' · ')
})

let snapTimer: ReturnType<typeof setTimeout> | null = null

/** How far the video area is from the device aspect, in CSS pixels (0 = exact match). */
function aspectDrift(): number {
  const el = canvas.value
  const area = el?.parentElement
  if (!el || !area || !el.width || !el.height || !area.clientHeight) return 0
  return Math.abs(area.clientWidth - (area.clientHeight * el.width) / el.height)
}

/** Lock manual resizing to the device's aspect ratio; chrome outside the picture is passed as extraHeight. */
async function lockAspect(el: HTMLCanvasElement): Promise<void> {
  const area = el.parentElement
  if (!area || !el.width || !el.height) return
  try {
    await window.scrctl.windows.setAspectRatio(el.width / el.height, window.innerHeight - area.clientHeight)
  } catch {
    // older main process / platform without support: snapToAspect covers the drag end
  }
}

/**
 * After a resize, force the window back onto the picture's ratio.
 * Prefer growing the short side: shrinking the long side often loses to the OS min width
 * (title bar), which is what left the side black bars when the window was very small.
 */
function snapToAspect(): void {
  const el = canvas.value
  const area = el?.parentElement
  if (!el || !area || !el.width || !el.height) return
  const w = window.innerWidth
  const h = window.innerHeight
  const bar = h - area.clientHeight
  const ratio = el.width / el.height
  const contentH = h - bar
  const idealW = Math.round(contentH * ratio)
  const idealH = Math.round(w / ratio) + bar
  if (Math.abs(w - idealW) <= 3) return

  let targetW = w
  let targetH = h
  if (w > idealW) {
    // too wide for the current height → raise the height (width may be pinned by the OS)
    targetH = idealH
  } else {
    // too narrow → widen
    targetW = idealW
  }
  if (Math.abs(targetW - w) > 1 || Math.abs(targetH - h) > 1) {
    window.resizeTo(window.outerWidth + (targetW - w), window.outerHeight + (targetH - h))
  }
}

function onWindowResize(): void {
  // Native aspect lock can still slip near the OS minimum size; snap when it drifts.
  if (aspectDrift() <= 3) return
  if (snapTimer) clearTimeout(snapTimer)
  snapTimer = setTimeout(snapToAspect, 150)
}

/** Resize the window so the video area has the device's aspect ratio (landscape devices need a wide window). */
function fitWindow(el: HTMLCanvasElement): void {
  const area = el.parentElement
  if (!area) return
  const barHeight = window.innerHeight - area.clientHeight
  let scale = Math.min(960 / el.width, 720 / el.height, 1)
  // stay above the aspect-locked minimum width so the first layout does not letterbox
  const minW = 360
  if (el.width * scale < minW) scale = minW / el.width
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
      // decided now: `status` is already 'live' by the time the lock has been applied
      const needFit = status.value !== 'live' || landscapeChanged
      void lockAspect(el).then(() => {
        if (needFit) fitWindow(el)
        requestAnimationFrame(() => {
          if (aspectDrift() > 3) snapToAspect()
        })
      })
    }
    el.getContext('2d')?.drawImage(frame, 0, 0)
    if (status.value !== 'live') status.value = 'live'
    fpsFrames++
    if (clockOffsetUs != null && Number.isFinite(frame.timestamp)) {
      const sample = (Date.now() * 1000 - frame.timestamp + clockOffsetUs) / 1000
      if (sample >= 0 && sample < 60_000) {
        latencyEma = latencyEma == null ? sample : latencyEma * (1 - LATENCY_EMA_ALPHA) + sample * LATENCY_EMA_ALPHA
        latencyMs.value = Math.round(latencyEma)
      }
    }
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
  } else if (e.type === 'clock') {
    clockOffsetUs = e.offsetUs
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
  clockOffsetUs = null
  latencyEma = null
  latencyMs.value = null
  // the pop-out window shows the real picture: the GPU decoder unless the settings say otherwise
  decoder = new H264Decoder({
    hardware: settings.settings.hardwareDecode,
    onFrame: draw,
    onNeedKeyFrame: () => handle?.requestKeyFrame()
  })
  handle = openStream(props.serial, 'full', { onPacket, onEvent })
}

// the parameters of this device changed (its own, or the defaults it follows): reconnect with them
watch(() => JSON.stringify(streamOptionsFor('full', props.serial)), connect)

onMounted(() => {
  document.title = props.serial
  window.addEventListener('resize', onWindowResize)
  window.addEventListener('resize', onBallResize)
  window.addEventListener('focus', onWindowFocus)
  wakeBall()
  focusKeyInput()
  fpsTimer = setInterval(() => {
    fps.value = fpsFrames
    fpsFrames = 0
  }, 1000)
  connect()
})

onBeforeUnmount(() => {
  window.removeEventListener('resize', onWindowResize)
  window.removeEventListener('resize', onBallResize)
  window.removeEventListener('focus', onWindowFocus)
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

// --- keyboard ------------------------------------------------------------------------------------
// A hidden textarea has the keyboard focus. Printable text (including IME composition, e.g. Chinese
// input) is read from it and forwarded as text events; navigation keys are forwarded as key events.
const keyInput = ref<HTMLTextAreaElement | null>(null)

const SPECIAL_KEYS: Record<string, Extract<ControlEvent, { type: 'key' }>['key']> = {
  Enter: 'enter',
  Backspace: 'backspace',
  Delete: 'delete',
  Tab: 'tab',
  ArrowUp: 'dpadUp',
  ArrowDown: 'dpadDown',
  ArrowLeft: 'dpadLeft',
  ArrowRight: 'dpadRight'
}

function focusKeyInput(): void {
  keyInput.value?.focus({ preventScroll: true })
}

/** Sends whatever the hidden textarea holds, then empties it. */
function flushText(): void {
  const el = keyInput.value
  if (!el || !el.value) return
  const text = el.value
  el.value = ''
  handle?.send({ type: 'text', text }, true)
}

function onKeyInputKeydown(e: KeyboardEvent): void {
  if (e.isComposing || e.keyCode === 229) return
  const name = SPECIAL_KEYS[e.key]
  if (name) {
    e.preventDefault()
    key(name)
  }
  // other keys: printable characters arrive through `input`; shortcuts (copy, paste, ...) keep their meaning
}

function onKeyInputInput(e: Event): void {
  // while an IME is composing, the text is not final yet; it is sent on compositionend
  if ((e as InputEvent).isComposing) return
  flushText()
}

function onPaste(e: ClipboardEvent): void {
  // handled here, so the pasted text must not also land in the hidden textarea
  e.preventDefault()
  const text = e.clipboardData?.getData('text')
  if (text) handle?.send({ type: 'text', text }, true)
}

function onWindowFocus(): void {
  // the app search box keeps the keyboard while the app list is open
  if (menuOpen.value && menuView.value === 'apps') return
  focusKeyInput()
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

// --- app list (inside the floating menu) -----------------------------------------------------
// The apps come a page at a time over the control channel; the next page is asked for when the end of the list is near.
const menuView = ref<'keys' | 'apps'>('keys')
const {
  apps,
  icons,
  total,
  loading: appsLoading,
  failed: appsFailed,
  query: appQuery,
  includeSystem: appSystem,
  reload: reloadApps,
  reset: resetApps,
  loadMore: loadMoreApps
} = useAppList(props.serial)
const appScroll = ref<HTMLElement | null>(null)
const appSearch = ref<HTMLInputElement | null>(null)

function openApps(): void {
  menuView.value = 'apps'
  reloadApps()
  void nextTick(() => appSearch.value?.focus({ preventScroll: true }))
}

function closeApps(): void {
  menuView.value = 'keys'
  resetApps()
  focusKeyInput()
}

function launchApp(packageName: string): void {
  // only this device: not mirrored to the group sync devices
  handle?.send({ type: 'startApp', name: packageName }, false)
  menuOpen.value = false
}

/** Asks for the next page when the end of the list is within about a screen. */
function fillApps(): void {
  const el = appScroll.value
  if (!el || appsLoading.value || !hasMore(apps.value.length, total.value)) return
  if (el.scrollHeight - el.scrollTop - el.clientHeight < 160) loadMoreApps()
}

// a page that does not fill the list yet (tall window, few matches) needs the next one right away
watch([apps, appsLoading], () => void nextTick(fillApps))

watch(menuOpen, (open) => {
  if (open) return
  menuView.value = 'keys'
  resetApps()
  focusKeyInput()
})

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
    @mousedown.prevent
    @pointermove="wakeBall"
  >
    <!-- keyboard sink: kept focused so that typing reaches the device; see the keyboard section above -->
    <textarea
      ref="keyInput"
      class="pointer-events-none absolute left-0 top-0 h-px w-px resize-none overflow-hidden opacity-0"
      tabindex="-1"
      autocapitalize="off"
      autocomplete="off"
      autocorrect="off"
      spellcheck="false"
      aria-hidden="true"
      @keydown="onKeyInputKeydown"
      @input="onKeyInputInput"
      @compositionend="flushText"
    ></textarea>
    <div class="relative flex min-h-0 flex-1 items-center justify-center">
      <canvas
        ref="canvas"
        class="h-full w-full touch-none select-none"
        :class="{ invisible: status !== 'live' }"
        @pointerdown="onPointerDown"
        @pointermove="onPointerMove"
        @pointerup="onPointerUp"
        @pointercancel="onPointerUp"
        @contextmenu.prevent="key('back')"
      ></canvas>

      <span
        v-if="settings.settings.showFps && status === 'live'"
        class="pointer-events-none absolute top-1.5 right-2 rounded bg-black/60 px-1.5 py-0.5 font-mono text-[10px] text-emerald-400"
        >{{ streamStatsLabel }}</span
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
        class="absolute left-1/2 top-1/2 z-20 -translate-x-1/2 -translate-y-1/2 rounded-3xl bg-[#1c1f2a]/90 shadow-2xl backdrop-blur-xl"
      >
        <div v-if="menuView === 'keys'" class="grid w-56 grid-cols-3 gap-1 p-3">
          <button
            v-for="b in buttons"
            :key="b.key"
            class="flex flex-col items-center gap-1 rounded-2xl py-2 text-slate-200 transition-colors hover:bg-white/10 active:bg-white/20"
            @click="press(b.key)"
          >
            <span class="material-symbols-outlined text-2xl">{{ b.icon }}</span>
            <span class="text-[10px] text-slate-400">{{ b.title }}</span>
          </button>
          <button
            class="flex flex-col items-center gap-1 rounded-2xl py-2 text-slate-200 transition-colors hover:bg-white/10 active:bg-white/20"
            @click="openApps"
          >
            <span class="material-symbols-outlined text-2xl">apps</span>
            <span class="text-[10px] text-slate-400">{{ t('popout.apps') }}</span>
          </button>
        </div>

        <div v-else class="flex h-[26rem] max-h-[80vh] w-72 flex-col gap-2 p-3">
          <div class="flex items-center gap-1">
            <button
              class="flex h-7 w-7 items-center justify-center rounded-full text-slate-300 hover:bg-white/10"
              :title="t('popout.appsBack')"
              @click="closeApps"
            >
              <span class="material-symbols-outlined text-lg">arrow_back</span>
            </button>
            <span class="flex-1 text-sm font-medium text-slate-200">{{ t('popout.apps') }}</span>
            <label class="flex cursor-pointer items-center gap-1.5 text-[11px] text-slate-400">
              <input v-model="appSystem" type="checkbox" class="accent-primary" />
              {{ t('popout.appsShowSystem') }}
            </label>
          </div>
          <!-- the root swallows mouse downs and pastes for the device; this box needs them for itself -->
          <input
            ref="appSearch"
            v-model="appQuery"
            type="text"
            class="w-full rounded-lg bg-white/10 px-3 py-1.5 text-xs text-slate-100 placeholder-slate-500 outline-none focus:bg-white/15"
            :placeholder="t('popout.appsSearch')"
            spellcheck="false"
            autocomplete="off"
            @mousedown.stop
            @paste.stop
          />
          <div ref="appScroll" class="min-h-0 flex-1 overflow-y-auto" @scroll.passive="fillApps">
            <button
              v-for="app in apps"
              :key="app.packageName"
              class="flex w-full items-center gap-3 rounded-xl px-2 py-1.5 text-left transition-colors hover:bg-white/10 active:bg-white/20"
              @click="launchApp(app.packageName)"
            >
              <img
                v-if="icons[app.packageName]"
                :src="icons[app.packageName]"
                class="h-10 w-10 shrink-0 rounded-xl"
                draggable="false"
                alt=""
              />
              <span
                v-else
                class="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-white/10 text-base font-semibold text-slate-300"
                >{{ placeholderLetter(app.label) }}</span
              >
              <span class="min-w-0 flex-1">
                <span class="block truncate text-xs text-slate-100">{{ app.label }}</span>
                <span class="block truncate text-[10px] text-slate-500">{{ app.packageName }}</span>
              </span>
            </button>
            <p v-if="appsLoading" class="py-3 text-center text-[11px] text-slate-500">{{ t('popout.appsLoading') }}</p>
            <div v-else-if="appsFailed" class="flex flex-col items-center gap-2 py-4 text-[11px] text-red-400">
              {{ t('popout.appsError') }}
              <button class="rounded-md bg-white/10 px-3 py-1 text-slate-200 hover:bg-white/20" @click="reloadApps">
                {{ t('popout.appsRetry') }}
              </button>
            </div>
            <p v-else-if="!apps.length" class="py-4 text-center text-[11px] text-slate-500">{{ t('popout.appsEmpty') }}</p>
            <p v-else-if="!hasMore(apps.length, total)" class="py-2 text-center text-[10px] text-slate-600">
              {{ t('popout.appsNoMore') }}
            </p>
          </div>
        </div>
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
