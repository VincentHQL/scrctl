<script setup lang="ts">
import { FitAddon } from '@xterm/addon-fit'
import { Terminal } from '@xterm/xterm'
import '@xterm/xterm/css/xterm.css'
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useDevicesStore } from '@/stores/devices'
import { scriptError, useScriptsStore } from '@/stores/scripts'

const props = defineProps<{ active: boolean }>()

const { t } = useI18n()
const scripts = useScriptsStore()
const devices = useDevicesStore()

const host = ref<HTMLElement | null>(null)
/** why there is no shell: no device, device not online, or the connection failed */
const error = ref('')

type Early = { kind: 'data'; id: number; data: string } | { kind: 'exit'; id: number }

let term: Terminal | null = null
let fit: FitAddon | null = null
let sessionId: number | null = null
/** a connect() is waiting for its session id; events that arrive before it are kept */
let opening = false
let early: Early[] = []
let generation = 0
let ended = false
let observer: ResizeObserver | null = null
let frame = 0
const stops: Array<() => void> = []

function closeSession(): void {
  if (sessionId !== null) window.scrctl.terminal.close(sessionId)
  sessionId = null
}

function deviceLabel(serial: string): string {
  const device = devices.list.find((item) => item.serial === serial)
  return device?.model || serial
}

function handle(event: Early): void {
  if (!term || event.id !== sessionId) return
  if (event.kind === 'data') {
    term.write(event.data)
    return
  }
  sessionId = null
  ended = true
  term.write(`\r\n\x1b[2m${t('studio.terminal.ended')}\x1b[0m\r\n`)
}

async function connect(): Promise<void> {
  if (!term || !fit) return
  const attempt = ++generation
  closeSession()
  early = []
  ended = false
  error.value = ''
  term.reset()

  const serial = scripts.deviceSerial
  const device = serial ? devices.list.find((item) => item.serial === serial) : undefined
  if (!serial || !device) {
    error.value = t('studio.terminal.noDevice')
    return
  }
  if (device.state !== 'online') {
    error.value = t('studio.terminal.offline', { device: deviceLabel(serial), state: device.rawState })
    return
  }

  if (host.value && host.value.offsetWidth > 0) fit.fit()
  term.write(`\x1b[2m${t('studio.terminal.connecting', { device: deviceLabel(serial) })}\x1b[0m`)
  opening = true
  try {
    const id = await window.scrctl.terminal.open(serial, term.cols, term.rows)
    if (attempt !== generation) {
      window.scrctl.terminal.close(id)
      return
    }
    sessionId = id
    term.reset()
    if (props.active) term.focus()
    const queued = early
    early = []
    for (const event of queued) handle(event)
  } catch (cause) {
    if (attempt === generation) {
      term.reset()
      error.value = scriptError(cause)
    }
  } finally {
    if (attempt === generation) opening = false
  }
}

function refit(): void {
  cancelAnimationFrame(frame)
  frame = requestAnimationFrame(() => {
    if (host.value && host.value.offsetWidth > 0 && host.value.offsetHeight > 0) fit?.fit()
  })
}

onMounted(() => {
  if (!host.value) return
  term = new Terminal({
    cursorBlink: true,
    fontSize: 12,
    fontFamily: '"JetBrains Mono", ui-monospace, Menlo, monospace',
    scrollback: 5000,
    theme: { background: '#080B14', foreground: '#e2e8f0', cursor: '#93c5fd', selectionBackground: '#3b82f655' }
  })
  fit = new FitAddon()
  term.loadAddon(fit)
  term.open(host.value)
  fit.fit()

  term.onData((data) => {
    if (sessionId !== null) window.scrctl.terminal.write(sessionId, data)
    else if (ended && !opening && data.includes('\r')) void connect()
  })
  term.onResize(({ cols, rows }) => {
    if (sessionId !== null) window.scrctl.terminal.resize(sessionId, cols, rows)
  })
  observer = new ResizeObserver(refit)
  observer.observe(host.value)

  stops.push(
    window.scrctl.terminal.onData(({ id, data }) => {
      const event: Early = { kind: 'data', id, data }
      if (opening && sessionId === null) early.push(event)
      else handle(event)
    }),
    window.scrctl.terminal.onExit(({ id }) => {
      const event: Early = { kind: 'exit', id }
      if (opening && sessionId === null) early.push(event)
      else handle(event)
    })
  )
  void connect()
})

// the shell follows the device chosen in the title bar, and the state of that device
watch(
  () => [scripts.deviceSerial, devices.list.find((item) => item.serial === scripts.deviceSerial)?.state],
  () => void connect()
)

watch(
  () => props.active,
  (active) => {
    if (!active) return
    refit()
    requestAnimationFrame(() => term?.focus())
  }
)

onBeforeUnmount(() => {
  generation++
  cancelAnimationFrame(frame)
  observer?.disconnect()
  for (const stop of stops) stop()
  closeSession()
  term?.dispose()
  term = null
})
</script>

<template>
  <div class="relative min-h-0 bg-[#080B14]">
    <div ref="host" class="h-full w-full px-3 py-1"></div>
    <div
      v-if="error"
      class="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-[#080B14] px-6 text-center text-xs"
    >
      <span class="material-symbols-outlined text-xl text-red-400">error</span>
      <p class="max-w-md text-red-300 select-text">{{ error }}</p>
      <button
        type="button"
        class="rounded-md border border-white/10 px-2 py-1 text-[11px] text-slate-300 hover:bg-white/10 hover:text-white"
        @click="connect"
      >
        {{ t('studio.terminal.retry') }}
      </button>
    </div>
  </div>
</template>
