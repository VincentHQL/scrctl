<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import type { StreamEvent, StreamPacket } from '@shared/types'
import { H264Decoder } from '@/services/h264'
import { runBatchAction } from '@/services/actions'
import { openStream, streamOptionsFor, type StreamHandle } from '@/services/streams'
import {
  COMPANION_WAIT_MS,
  MAX_STREAM_RETRIES,
  STREAM_RETRY_DELAY_MS,
  THUMBNAIL_FPS,
  THUMBNAIL_MAX_HEIGHT,
  VIEWPORT_MARGIN
} from '@/services/wall'
import { useCompanionStore } from '@/stores/companion'
import { useGroupsStore } from '@/stores/groups'
import { useSelectionStore } from '@/stores/selection'
import { useTasksStore } from '@/stores/tasks'
import { useUiStore } from '@/stores/ui'
import { useSettingsStore } from '@/stores/settings'
import type { DeviceView } from '@/types'

const props = defineProps<{ device: DeviceView; compact?: boolean }>()

const { t } = useI18n()
const selection = useSelectionStore()
const tasks = useTasksStore()
const ui = useUiStore()
const groups = useGroupsStore()
const settings = useSettingsStore()
const companion = useCompanionStore()

const root = ref<HTMLElement | null>(null)
const canvas = ref<HTMLCanvasElement | null>(null)
const hasFrame = ref(false)
const failure = ref('')

const selected = computed(() => selection.has(props.device.serial))
const online = computed(() => props.device.state === 'online')
const task = computed(() => tasks.taskOf(props.device.serial))
const phoneControlled = computed(() => companion.isControlled(props.device.serial))
const wantsStream = computed(() => online.value && !props.device.mock && !phoneControlled.value)

const wifi = computed(() => props.device.connection === 'wifi')
const connectionLabel = computed(() => (wifi.value ? 'Wi-Fi' : 'USB'))
const connectionIcon = computed(() => (wifi.value ? 'wifi' : 'usb'))
const versionLabel = computed(() => (props.device.androidVersion ? `Android ${props.device.androidVersion}` : ''))

// --- stream / decode lifecycle -------------------------------------------------------------
let handle: StreamHandle | null = null
let decoder: H264Decoder | null = null
let onScreen = false
let pageVisible = !document.hidden
let sentVisible = true
let lastDraw = 0
let retries = 0
let retryTimer: ReturnType<typeof setTimeout> | null = null
let companionWaitTimer: ReturnType<typeof setTimeout> | null = null
let observer: IntersectionObserver | null = null
/** Phone companion owns this device; wall must wait instead of reclaiming. */
let companionHeld = false

function draw(frame: VideoFrame): void {
  const now = performance.now()
  // thumbnails repaint at a low rate; every other decoded frame is dropped right away
  if (now - lastDraw < 1000 / THUMBNAIL_FPS || !canvas.value) {
    frame.close()
    return
  }
  lastDraw = now
  const scale = Math.min(1, THUMBNAIL_MAX_HEIGHT / frame.displayHeight)
  const w = Math.round(frame.displayWidth * scale)
  const h = Math.round(frame.displayHeight * scale)
  const el = canvas.value
  if (el.width !== w || el.height !== h) {
    el.width = w
    el.height = h
  }
  el.getContext('2d')?.drawImage(frame, 0, 0, w, h)
  frame.close()
  if (!hasFrame.value) hasFrame.value = true
  retries = 0
  companionHeld = false
}

function handlePacket(packet: StreamPacket): void {
  decoder?.push(packet.kind, packet.pts, packet.data)
}

function handleEvent(event: StreamEvent): void {
  if (event.type === 'error') {
    failure.value = event.message
  } else if (event.type === 'stopped') {
    handle = null
    sentVisible = true
    closeDecoder()
    if (event.reason === 'companion relay') {
      companionHeld = true
      hasFrame.value = false
      // Prefer companion store events; soft poll is a fallback if the hang-up notice is missed.
      scheduleCompanionWait()
      return
    }
    companionHeld = false
    scheduleRetry()
  }
}

function scheduleRetry(): void {
  if (!wantsStream.value || companionHeld || retries >= MAX_STREAM_RETRIES || retryTimer) return
  retries++
  retryTimer = setTimeout(() => {
    retryTimer = null
    if (wantsStream.value && !companionHeld) startStream()
  }, STREAM_RETRY_DELAY_MS)
}

/** Soft poll: resume the wall thumbnail after the phone hangs up, without killing the relay. */
function scheduleCompanionWait(): void {
  if (!wantsStream.value || companionWaitTimer) return
  companionWaitTimer = setTimeout(() => {
    companionWaitTimer = null
    if (!wantsStream.value || handle) return
    startStream()
  }, COMPANION_WAIT_MS)
}

function startStream(): void {
  if (handle || !wantsStream.value) return
  failure.value = ''
  sentVisible = true
  handle = openStream(props.device.serial, 'wall', { onPacket: handlePacket, onEvent: handleEvent })
  syncDecode()
}

function stopStream(): void {
  if (retryTimer) clearTimeout(retryTimer)
  retryTimer = null
  if (companionWaitTimer) clearTimeout(companionWaitTimer)
  companionWaitTimer = null
  companionHeld = false
  handle?.close()
  handle = null
  closeDecoder()
}

function closeDecoder(): void {
  decoder?.close()
  decoder = null
}

/** Decode only while the tile is in the viewport and the window is visible. */
function syncDecode(): void {
  // autoThrottle: nothing is decoded while the window is minimized or hidden
  const active = onScreen && (pageVisible || !settings.settings.autoThrottle) && !!handle
  if (active && !decoder) {
    decoder = new H264Decoder({ hardware: false, onFrame: draw, onNeedKeyFrame: () => handle?.requestKeyFrame() })
  } else if (!active && decoder) {
    closeDecoder()
  }
  if (handle && sentVisible !== active) {
    sentVisible = active
    handle.setVisible(active)
  }
}

function onVisibilityChange(): void {
  pageVisible = !document.hidden
  syncDecode()
}

// the parameters of this device changed (its own, or the defaults it follows): reconnect with them
watch(
  () => JSON.stringify(streamOptionsFor('wall', props.device.serial)),
  () => {
    if (!handle) return
    stopStream()
    retries = 0
    startStream()
  }
)

watch(() => settings.settings.autoThrottle, syncDecode)

watch(wantsStream, (wanted) => {
  if (wanted) {
    retries = 0
    companionHeld = false
    startStream()
  } else {
    stopStream()
    hasFrame.value = false
  }
})

watch(phoneControlled, (held) => {
  if (held) {
    companionHeld = true
    hasFrame.value = false
    failure.value = ''
    if (handle) {
      handle.close()
      handle = null
      closeDecoder()
    }
  } else if (online.value && !props.device.mock) {
    companionHeld = false
    retries = 0
    startStream()
  }
})

onMounted(() => {
  document.addEventListener('visibilitychange', onVisibilityChange)
  observer = new IntersectionObserver(
    (entries) => {
      onScreen = entries[entries.length - 1].isIntersecting
      syncDecode()
    },
    { rootMargin: VIEWPORT_MARGIN }
  )
  if (root.value) observer.observe(root.value)
  startStream()
})

onBeforeUnmount(() => {
  document.removeEventListener('visibilitychange', onVisibilityChange)
  observer?.disconnect()
  stopStream()
})

// --- actions -------------------------------------------------------------------------------
function open(): void {
  if (phoneControlled.value) return
  void window.scrctl.windows.openPopout(props.device.serial)
}

async function reclaim(): Promise<void> {
  if (!phoneControlled.value || companion.isReclaiming(props.device.serial)) return
  try {
    await companion.reclaim(props.device.serial)
    void window.scrctl.windows.openPopout(props.device.serial)
  } catch (error) {
    ui.notify(error instanceof Error ? error.message : String(error), 'error')
  }
}

function reboot(): void {
  void runBatchAction('reboot', [props.device.serial], { confirm: true })
}

function reconnect(): void {
  void runBatchAction('reconnect', [props.device.serial])
}

function remove(): void {
  if (groups.groupOf(props.device.serial)) {
    groups.assign([props.device.serial], null)
    ui.notify(t('device.removedFromGroup', { n: props.device.number }))
  } else {
    ui.notify(t('device.cannotRemoveOnline'), 'error')
  }
}

function showInfo(): void {
  ui.infoSerial = props.device.serial
}

function showCompanionQr(): void {
  ui.companionSerial = props.device.serial
}

function editEncoding(): void {
  ui.streamSerial = props.device.serial
}
</script>

<template>
  <div
    ref="root"
    class="surface-dark group relative flex aspect-[9/16] cursor-pointer flex-col overflow-hidden rounded-xl border transition-all duration-300"
    :class="[
      selected
        ? 'border-primary ring-2 ring-primary/70'
        : phoneControlled
          ? 'border-amber-500/40'
          : online
            ? 'border-white/10 hover:border-primary'
            : device.state === 'abnormal'
              ? 'border-red-500/30'
              : 'border-white/5',
      online ? 'bg-slate-900' : 'bg-slate-950'
    ]"
    @click="selection.toggle(device.serial)"
    @dblclick.prevent="open"
  >
    <!-- live thumbnail (hidden while phone companion owns the device) -->
    <canvas
      v-show="hasFrame && online && !phoneControlled"
      ref="canvas"
      class="absolute inset-0 h-full w-full bg-black object-contain"
    ></canvas>
    <div
      v-if="online && phoneControlled"
      class="absolute inset-0 z-[5] flex flex-col items-center justify-center gap-3 bg-linear-to-b from-slate-800 to-slate-900 text-amber-500/80"
    >
      <span class="material-symbols-outlined text-5xl">phonelink_lock</span>
      <span class="px-3 text-center text-[10px] font-medium text-amber-400/90">{{
        t('device.companionControlled')
      }}</span>
      <button
        class="rounded-full bg-amber-400 px-4 py-1.5 text-[10px] font-bold text-slate-900 shadow-lg shadow-amber-500/20 transition-colors hover:bg-amber-300 disabled:opacity-60"
        :disabled="companion.isReclaiming(device.serial)"
        @click.stop="reclaim"
      >
        {{
          companion.isReclaiming(device.serial) ? t('device.companionReclaiming') : t('device.companionReclaim')
        }}
      </button>
    </div>
    <div
      v-else-if="online && !hasFrame"
      class="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-linear-to-b from-slate-800 to-slate-900 text-slate-600"
    >
      <span class="material-symbols-outlined text-5xl">{{ failure ? 'cloud_off' : 'smartphone' }}</span>
      <span v-if="failure" class="line-clamp-3 px-3 text-center text-[10px] text-red-400/80">{{ failure }}</span>
      <span v-else-if="!device.mock" class="text-[10px] text-slate-500">{{ t('device.connecting') }}</span>
    </div>

    <!-- top bar -->
    <div class="relative z-10 space-y-1 bg-linear-to-b from-black/90 via-black/70 to-transparent p-2.5">
      <div class="flex items-center justify-between">
        <div class="flex items-center gap-1.5">
          <span
            class="h-1.5 w-1.5 rounded-full"
            :class="
              online ? 'animate-pulse bg-accent-success' : device.state === 'abnormal' ? 'bg-red-500' : 'bg-slate-500'
            "
          ></span>
          <span class="font-mono font-bold tracking-wide text-white" :class="compact ? 'text-[10px]' : 'text-[11px]'"
            >ID: {{ device.number }}</span
          >
        </div>
        <span
          v-if="!compact"
          class="flex items-center gap-0.5 rounded border px-1.5 py-0.5 font-mono text-[9px] leading-none"
          :class="
            !online
              ? 'border-red-500/20 bg-red-500/10 text-red-400'
              : wifi
                ? 'border-emerald-500/20 bg-emerald-500/10 text-emerald-400'
                : 'border-blue-500/20 bg-blue-500/10 text-blue-400'
          "
        >
          <span class="material-symbols-outlined text-[11px]">{{ connectionIcon }}</span>{{ connectionLabel }}
        </span>
      </div>
    </div>

    <!-- selected mark -->
    <span
      v-if="selected"
      class="material-symbols-outlined absolute top-2 right-2 z-30 rounded-full bg-primary text-base text-white"
      style="font-variation-settings: 'FILL' 1"
      >check_circle</span
    >

    <!-- offline / abnormal -->
    <div
      v-if="!online"
      class="absolute inset-0 z-0 flex flex-col items-center justify-center"
      :class="device.state === 'abnormal' ? 'bg-red-500/10' : 'bg-slate-500/5'"
    >
      <span
        class="material-symbols-outlined mb-2 text-4xl"
        :class="device.state === 'abnormal' ? 'text-red-500' : 'text-slate-600'"
        >{{ device.state === 'abnormal' ? 'report_problem' : 'power_off' }}</span
      >
      <span
        class="text-[10px] font-bold uppercase"
        :class="device.state === 'abnormal' ? 'text-red-400' : 'text-slate-500'"
        >{{
          device.state === 'abnormal'
            ? device.rawState === 'unauthorized'
              ? t('device.unauthorized')
              : t('device.commError')
            : t('device.offlineStandby')
        }}</span
      >
      <div class="mt-4 flex max-w-full flex-wrap items-center justify-center gap-2 px-2">
        <button
          class="rounded-full bg-red-500 px-4 py-1.5 text-[10px] font-bold text-white shadow-lg shadow-red-500/20 transition-colors hover:bg-red-600"
          @click.stop="reconnect"
        >
          {{ t('device.reconnectDevice') }}
        </button>
      </div>
    </div>

    <!-- hover actions (plain translucent background: backdrop-blur on every tile is expensive) -->
    <div
      v-if="online"
      class="pointer-events-none absolute inset-0 z-20 flex flex-col items-center justify-center gap-3 bg-primary/60 opacity-0 transition-opacity group-hover:opacity-100"
    >
      <button
        v-if="!phoneControlled"
        class="pointer-events-auto flex w-3/4 items-center justify-center gap-1 rounded-lg bg-white py-2 text-[11px] font-bold text-primary shadow-xl transition-transform active:scale-95"
        @click.stop="open"
      >
        <span class="material-symbols-outlined text-sm">open_in_new</span> {{ t('device.quickOpen') }}
      </button>
      <button
        v-else
        class="pointer-events-auto flex w-3/4 items-center justify-center gap-1 rounded-lg bg-amber-400 py-2 text-[11px] font-bold text-slate-900 shadow-xl transition-transform active:scale-95 disabled:opacity-60"
        :disabled="companion.isReclaiming(device.serial)"
        @click.stop="reclaim"
      >
        <span class="material-symbols-outlined text-sm">phonelink_erase</span>
        {{
          companion.isReclaiming(device.serial) ? t('device.companionReclaiming') : t('device.companionReclaim')
        }}
      </button>
      <div v-if="!compact" class="pointer-events-auto flex gap-1.5">
        <button
          class="rounded-lg border border-white/10 bg-black/40 p-2 text-white transition-colors hover:bg-white/20"
          :title="t('device.reboot')"
          @click.stop="reboot"
        >
          <span class="material-symbols-outlined text-lg leading-none">refresh</span>
        </button>
        <button
          class="rounded-lg border border-white/10 bg-black/40 p-2 text-white transition-colors hover:bg-red-500/40"
          :title="t('device.removeOrDelete')"
          @click.stop="remove"
        >
          <span class="material-symbols-outlined text-lg leading-none">delete</span>
        </button>
        <button
          v-if="!phoneControlled"
          class="rounded-lg border border-white/10 bg-black/40 p-2 text-white transition-colors hover:bg-white/20"
          :title="t('streamDialog.openTitle')"
          @click.stop="editEncoding"
        >
          <span class="material-symbols-outlined text-lg leading-none">tune</span>
        </button>
        <button
          class="rounded-lg border border-white/10 bg-black/40 p-2 text-white transition-colors hover:bg-white/20"
          :title="t('companion.title')"
          @click.stop="showCompanionQr"
        >
          <span class="material-symbols-outlined text-lg leading-none">qr_code_2</span>
        </button>
        <button
          class="rounded-lg border border-white/10 bg-black/40 p-2 text-white transition-colors hover:bg-white/20"
          :title="t('device.details')"
          @click.stop="showInfo"
        >
          <span class="material-symbols-outlined text-lg leading-none">info</span>
        </button>
      </div>
    </div>

    <!-- bottom bar -->
    <div
      class="absolute inset-x-0 bottom-0 z-10 space-y-2 bg-linear-to-t from-black/95 via-black/80 to-transparent pt-6"
      :class="compact ? 'p-2' : 'p-3'"
    >
      <div v-if="!compact" class="flex min-w-0 items-center gap-1.5 px-0.5">
        <span
          class="h-1.5 w-1.5 shrink-0 rounded-full"
          :class="
            !online
              ? 'bg-red-500'
              : phoneControlled
                ? 'animate-pulse bg-amber-400'
                : task
                  ? 'animate-pulse bg-emerald-400'
                  : 'bg-slate-500'
          "
        ></span>
        <span
          class="truncate text-[11px] font-medium"
          :class="!online ? 'text-red-400' : phoneControlled ? 'text-amber-300' : 'text-slate-200'"
          >{{
            !online
              ? t('device.noTaskOffline')
              : phoneControlled
                ? t('device.companionControlled')
                : (task ?? t('device.idle'))
          }}</span
        >
      </div>
      <div class="flex min-w-0 items-center justify-between gap-1.5">
        <div class="flex min-w-0 flex-1 items-center gap-1.5">
          <span v-if="!compact" class="material-symbols-outlined shrink-0 text-[15px] text-slate-400">smartphone</span>
          <span class="truncate font-semibold tracking-tight text-slate-100" :class="compact ? 'text-[10px]' : 'text-xs'">{{
            device.model
          }}</span>
        </div>
        <span
          v-if="!compact && versionLabel"
          class="max-w-[45%] truncate rounded-full border border-white/10 bg-white/10 px-2 py-0.5 font-mono text-[10px] text-slate-300"
          :title="versionLabel"
          >{{ versionLabel }}</span
        >
      </div>
    </div>
  </div>
</template>
