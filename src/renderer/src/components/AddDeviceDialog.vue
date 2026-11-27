<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import QRCode from 'qrcode'
import { DEFAULT_ADB_PORT, isIPv4, isPort, parseTargets, splitAddress } from '@shared/address'
import type { AdbStatus, ConnectResult, DiscoveredService } from '@shared/types'
import { useFiltersStore } from '@/stores/filters'
import { useGroupsStore } from '@/stores/groups'
import { useUiStore } from '@/stores/ui'

type Tab = 'direct' | 'pair' | 'discover' | 'qr' | 'batch'
type Feedback = { kind: 'info' | 'success' | 'error'; text: string }
type Probe = { state: 'idle' | 'checking' | 'ok' | 'fail'; text: string }
type QrState = 'idle' | 'waiting' | 'pairing' | 'connecting' | 'done' | 'failed' | 'expired'
type BatchRow = { address: string; state: 'pending' | 'running' | 'ok' | 'fail'; message: string }

const { t } = useI18n()
const ui = useUiStore()
const groups = useGroupsStore()
const filters = useFiltersStore()

const tab = ref<Tab>('direct')
const busy = ref(false)
const feedback = ref<Feedback | null>(null)
const showHelp = ref(false)
const adb = ref<AdbStatus | null>(null)
const groupId = ref('')

// direct
const ip = ref('')
const port = ref(String(DEFAULT_ADB_PORT))
// the text of the idle state is looked up when it is shown, so that it follows the language
const probe = ref<Probe>({ state: 'idle', text: '' })
const portInput = ref<HTMLInputElement | null>(null)
const ipInput = ref<HTMLInputElement | null>(null)

// wireless debugging (pair)
const pairAddress = ref('')
const pairCode = ref('')
const pairConnectPort = ref('')

// mdns
const services = ref<DiscoveredService[]>([])
const scanning = ref(false)
const picked = ref<Set<string>>(new Set())

// qr
const qrState = ref<QrState>('idle')
const qrImage = ref('')
const qrMessage = ref('')
let qrToken = 0

// batch
const batchText = ref('')
const batchRows = ref<BatchRow[]>([])

const inputClass =
  'w-full rounded-lg border border-white/10 bg-white/5 px-3 py-2.5 font-mono text-xs text-white placeholder-slate-500 outline-none transition-all focus:ring-1 focus:ring-primary'
const cardClass = 'rounded-xl border border-white/10 bg-[#131929] p-6 shadow-lg'
const labelClass = 'flex items-center justify-between text-xs font-semibold text-slate-300'

const tabs = computed<{ id: Tab; icon: string; label: string; hint?: string }[]>(() => [
  { id: 'direct', icon: 'wifi', label: t('add.tabDirect') },
  { id: 'pair', icon: 'settings_remote', label: t('add.tabPair'), hint: 'Android 11+' },
  { id: 'discover', icon: 'radar', label: t('add.tabDiscover') },
  { id: 'qr', icon: 'qr_code_scanner', label: t('add.tabQr'), hint: 'Android 11+' },
  { id: 'batch', icon: 'playlist_add', label: t('add.tabBatch') }
])

const connectServices = computed(() => services.value.filter((s) => s.kind === 'connect'))
const pairingServices = computed(() => services.value.filter((s) => s.kind === 'pairing'))

const groupOptions = computed(() => {
  const rows: { id: string; label: string }[] = []
  const walk = (nodes: typeof groups.tree, depth: number): void => {
    for (const n of nodes) {
      rows.push({ id: n.id, label: `${'　'.repeat(depth)}${n.name}` })
      walk(n.children, depth + 1)
    }
  }
  walk(groups.tree, 0)
  return rows
})

const ipValid = computed(() => isIPv4(ip.value.trim()))
const portValid = computed(() => isPort(port.value))
const directAddress = computed(() => `${ip.value.trim()}:${port.value.trim()}`)

const pairAddressValid = computed(() => {
  const a = splitAddress(pairAddress.value)
  return !!a && pairAddress.value.includes(':')
})
const pairCodeValid = computed(() => /^\d{6}$/.test(pairCode.value.trim()))
const pairConnectPortValid = computed(() => !pairConnectPort.value.trim() || isPort(pairConnectPort.value))

const batch = computed(() => parseTargets(batchText.value))

const canSubmit = computed(() => {
  if (busy.value) return false
  switch (tab.value) {
    case 'direct':
      return ipValid.value && portValid.value
    case 'pair':
      return pairAddressValid.value && pairCodeValid.value && pairConnectPortValid.value
    case 'discover':
      return picked.value.size > 0
    case 'batch':
      return batch.value.targets.length > 0
    default:
      return false
  }
})

const submitLabel = computed(() => {
  switch (tab.value) {
    case 'pair':
      return t('add.submitPair')
    case 'discover':
      return t('add.submitDiscover', { n: picked.value.size })
    case 'batch':
      return t('add.submitBatch', { n: batch.value.targets.length })
    default:
      return t('add.submitDirect')
  }
})

function close(): void {
  ui.addDeviceOpen = false
}

function hostOf(address: string): string {
  return address.split(':')[0]
}

// --- background state -------------------------------------------------------------------------

async function refreshStatus(): Promise<void> {
  adb.value = await window.scrctl.devices.adbStatus()
}

async function scan(): Promise<void> {
  if (scanning.value) return
  scanning.value = true
  try {
    services.value = await window.scrctl.devices.discover()
    const live = new Set(connectServices.value.map((s) => s.address))
    picked.value = new Set([...picked.value].filter((a) => live.has(a)))
  } finally {
    scanning.value = false
  }
}

let poller: ReturnType<typeof setInterval> | null = null

function reset(): void {
  tab.value = 'direct'
  busy.value = false
  feedback.value = null
  showHelp.value = false
  probe.value = { state: 'idle', text: '' }
  port.value = String(DEFAULT_ADB_PORT)
  pairCode.value = ''
  picked.value = new Set()
  rowState.value = {}
  batchRows.value = []
  qrState.value = 'idle'
  const sel = filters.selection
  groupId.value = sel.kind === 'group' && groups.byId.has(sel.id) ? sel.id : ''
}

watch(
  () => ui.addDeviceOpen,
  (open) => {
    if (open) {
      reset()
      void refreshStatus()
      void scan()
      poller = setInterval(() => {
        void scan()
        void refreshStatus()
      }, 8000)
      setTimeout(() => ipInput.value?.focus(), 50)
    } else {
      qrToken++
      if (poller) clearInterval(poller)
      poller = null
    }
  }
)

watch(tab, (next) => {
  feedback.value = null
  qrToken++
  if (next === 'qr') void startQr()
  if (next === 'discover') void scan()
})

watch([ip, port], () => {
  probe.value = { state: 'idle', text: '' }
})

function onKey(event: KeyboardEvent): void {
  if (ui.addDeviceOpen && event.key === 'Escape' && !ui.prompt) close()
}
onMounted(() => window.addEventListener('keydown', onKey))
onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKey)
  qrToken++
  if (poller) clearInterval(poller)
})

// --- connecting -------------------------------------------------------------------------------

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/** adb connect + put the device into the chosen group. */
async function connect(address: string): Promise<ConnectResult> {
  const result = await window.scrctl.devices.connectWifi(address)
  if (result.ok) {
    const serial = splitAddress(address) ? address : `${address}:${DEFAULT_ADB_PORT}`
    if (groupId.value) groups.assign([serial], groupId.value)
  }
  return result
}

function finish(text: string): void {
  ui.notify(text, 'success')
  close()
}

async function runProbe(): Promise<void> {
  if (!ipValid.value || !portValid.value) {
    probe.value = { state: 'fail', text: t('add.probeInvalid') }
    return
  }
  probe.value = { state: 'checking', text: t('add.probeChecking') }
  const result = await window.scrctl.devices.probe(ip.value.trim(), Number(port.value))
  probe.value = result.ok
    ? { state: 'ok', text: t('add.probeOk', { ms: result.ms }) }
    : {
        state: 'fail',
        text: result.message === 'timeout' ? t('add.timeout') : t('add.unreachable', { reason: result.message })
      }
}

async function submitDirect(): Promise<void> {
  feedback.value = { kind: 'info', text: t('add.connecting', { address: directAddress.value }) }
  const result = await connect(directAddress.value)
  if (result.ok) finish(t('add.connected', { address: directAddress.value }))
  else feedback.value = { kind: 'error', text: result.message || t('add.connectFailed') }
}

async function submitPair(): Promise<void> {
  const address = pairAddress.value.trim()
  feedback.value = { kind: 'info', text: t('add.pairing', { address }) }
  const paired = await window.scrctl.devices.pair(address, pairCode.value.trim())
  if (!paired.ok) {
    feedback.value = { kind: 'error', text: paired.message || t('add.pairFailed') }
    return
  }
  const host = hostOf(address)
  let target = pairConnectPort.value.trim() ? `${host}:${pairConnectPort.value.trim()}` : ''
  if (!target) {
    feedback.value = { kind: 'info', text: t('add.pairedSearching') }
    for (let i = 0; i < 5 && !target; i++) {
      await scan()
      target = connectServices.value.find((s) => hostOf(s.address) === host)?.address ?? ''
      if (!target) await sleep(1000)
    }
  }
  if (!target) {
    feedback.value = {
      kind: 'error',
      text: t('add.pairedNoPort')
    }
    return
  }
  const result = await connect(target)
  if (result.ok) finish(t('add.pairedConnected', { address: target }))
  else feedback.value = { kind: 'error', text: result.message || t('add.connectFailed') }
}

/** Why a discovered device could not be connected. */
type FailKind = 'net' | 'auth'
type RowState = { ok: boolean; kind?: FailKind; text: string }
const rowState = ref<Record<string, RowState>>({})

function netMessage(code: string): string {
  if (code === 'timeout') return t('add.netTimeout')
  return t('add.netUnreachable', { code })
}

/**
 * Connects a discovered device. The TCP probe comes first so that an unreachable network (routing, Local
 * Network permission, sleep) is reported separately from an adb failure, which for wireless debugging almost
 * always means the phone has not been paired with this computer yet.
 */
async function connectDiscovered(address: string): Promise<RowState> {
  const { host, port: p } = splitAddress(address)!
  const reachable = await window.scrctl.devices.probe(host, p)
  if (!reachable.ok) {
    return { ok: false, kind: 'net', text: netMessage(reachable.message) }
  }
  const result = await connect(address)
  if (result.ok) return { ok: true, text: t('add.connectedShort') }
  return {
    ok: false,
    kind: 'auth',
    text: t('add.authFailed', { reason: result.message || t('add.none') })
  }
}

/** Opens the pairing tab for a device that is reachable but not paired. */
function pairDiscovered(address: string): void {
  const host = hostOf(address)
  pairAddress.value = pairingServices.value.find((s) => hostOf(s.address) === host)?.address ?? host
  pairCode.value = ''
  tab.value = 'pair'
}

async function submitDiscover(): Promise<void> {
  const addresses = [...picked.value]
  let ok = 0
  const failures: string[] = []
  for (const [i, address] of addresses.entries()) {
    feedback.value = { kind: 'info', text: t('add.connectingProgress', { i: i + 1, total: addresses.length, address }) }
    const state = await connectDiscovered(address)
    rowState.value = { ...rowState.value, [address]: state }
    if (state.ok) ok++
    else failures.push(`${address}: ${state.text}`)
  }
  if (!failures.length) finish(t('add.connectedDevices', { n: ok }, ok))
  else {
    feedback.value = {
      kind: 'error',
      text: `${t('add.summary', { ok, failed: failures.length })}\n${failures.join('\n')}`
    }
  }
}

async function submitBatch(): Promise<void> {
  const rows: BatchRow[] = batch.value.targets.map((address) => ({ address, state: 'pending', message: '' }))
  batchRows.value = rows
  let next = 0
  const worker = async (): Promise<void> => {
    while (next < rows.length) {
      const row = rows[next++]
      row.state = 'running'
      // unreachable hosts would otherwise block for adb's full 15 s timeout
      const { host, port: p } = splitAddress(row.address)!
      const reachable = await window.scrctl.devices.probe(host, p)
      if (!reachable.ok) {
        row.state = 'fail'
        row.message =
          reachable.message === 'timeout' ? t('add.timeout') : t('add.unreachable', { reason: reachable.message })
        continue
      }
      const result = await connect(row.address)
      row.state = result.ok ? 'ok' : 'fail'
      row.message = result.ok ? t('add.connectedShort') : result.message || t('add.failed')
    }
  }
  await Promise.all(Array.from({ length: Math.min(6, rows.length) }, worker))
  const ok = rows.filter((r) => r.state === 'ok').length
  if (ok === rows.length) finish(t('add.connectedDevices', { n: ok }, ok))
  else feedback.value = { kind: 'error', text: t('add.summaryRetry', { ok, failed: rows.length - ok }) }
}

async function submit(): Promise<void> {
  if (!canSubmit.value) return
  busy.value = true
  try {
    if (tab.value === 'direct') await submitDirect()
    else if (tab.value === 'pair') await submitPair()
    else if (tab.value === 'discover') await submitDiscover()
    else if (tab.value === 'batch') await submitBatch()
  } finally {
    busy.value = false
  }
}

// --- QR pairing -------------------------------------------------------------------------------

function randomText(length: number): string {
  const alphabet = 'abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789'
  const bytes = crypto.getRandomValues(new Uint8Array(length))
  return Array.from(bytes, (b) => alphabet[b % alphabet.length]).join('')
}

async function startQr(): Promise<void> {
  const token = ++qrToken
  const alive = (): boolean => token === qrToken && ui.addDeviceOpen && tab.value === 'qr'
  const name = `scrctl-${randomText(8)}`
  const password = randomText(12)
  qrState.value = 'waiting'
  qrMessage.value = t('add.qrWaiting')
  qrImage.value = await QRCode.toDataURL(`WIFI:T:ADB;S:${name};P:${password};;`, {
    margin: 1,
    width: 240,
    errorCorrectionLevel: 'M'
  })
  if (!alive()) return

  const deadline = Date.now() + 120_000
  let pairing: DiscoveredService | undefined
  while (alive() && !pairing) {
    if (Date.now() > deadline) {
      qrState.value = 'expired'
      qrMessage.value = t('add.qrExpired')
      return
    }
    await scan()
    pairing = pairingServices.value.find((s) => s.name === name)
    if (!pairing) await sleep(1500)
  }
  if (!alive() || !pairing) return

  qrState.value = 'pairing'
  qrMessage.value = t('add.qrPairing')
  const paired = await window.scrctl.devices.pair(pairing.address, password)
  if (!alive()) return
  if (!paired.ok) {
    qrState.value = 'failed'
    qrMessage.value = paired.message || t('add.qrPairFailed')
    return
  }

  qrState.value = 'connecting'
  qrMessage.value = t('add.qrConnecting')
  const host = hostOf(pairing.address)
  for (let i = 0; i < 10 && alive(); i++) {
    await scan()
    const target = connectServices.value.find((s) => hostOf(s.address) === host)
    if (target) {
      const result = await connect(target.address)
      if (!alive()) return
      if (result.ok) {
        qrState.value = 'done'
        finish(t('add.pairedConnected', { address: target.address }))
      } else {
        qrState.value = 'failed'
        qrMessage.value = result.message || t('add.connectFailed')
      }
      return
    }
    await sleep(1000)
  }
  if (alive()) {
    qrState.value = 'failed'
    qrMessage.value = t('add.qrNoPort')
  }
}

// --- small helpers for the template ---------------------------------------------------------------

function togglePicked(address: string): void {
  const next = new Set(picked.value)
  if (next.has(address)) next.delete(address)
  else next.add(address)
  picked.value = next
}

function toggleAllPicked(): void {
  picked.value =
    picked.value.size === connectServices.value.length
      ? new Set()
      : new Set(connectServices.value.map((s) => s.address))
}

function usePort(value: string): void {
  port.value = value
}

function customPort(): void {
  if (port.value === '5555' || port.value === '5554') port.value = ''
  portInput.value?.focus()
}

const feedbackClass = {
  info: 'border-primary/30 bg-primary/10 text-blue-300',
  success: 'border-accent-success/30 bg-accent-success/10 text-accent-success',
  error: 'border-red-500/30 bg-red-500/10 text-red-300'
} as const

const probeClass = {
  idle: 'border-white/10 bg-white/5 text-slate-400',
  checking: 'border-primary/30 bg-primary/10 text-blue-300',
  ok: 'border-accent-success/30 bg-accent-success/15 text-accent-success',
  fail: 'border-red-500/30 bg-red-500/10 text-red-300'
} as const

const probeIcon = { idle: 'speed', checking: 'progress_activity', ok: 'check_circle', fail: 'error' } as const

const tips = computed<Record<Tab, string[]>>(() => ({
  direct: [t('add.tips.direct1'), t('add.tips.direct2'), t('add.tips.direct3')],
  pair: [t('add.tips.pair1'), t('add.tips.pair2'), t('add.tips.pair3')],
  discover: [t('add.tips.discover1'), t('add.tips.discover2'), t('add.tips.discover3')],
  qr: [t('add.tips.qr1'), t('add.tips.qr2'), t('add.tips.qr3')],
  batch: [t('add.tips.batch1'), t('add.tips.batch2'), t('add.tips.batch3')]
}))

const helpItems = computed(() => [1, 2, 3, 4, 5, 6].map((i) => t(`add.help.item${i}`)))
</script>

<template>
  <div
    v-if="ui.addDeviceOpen"
    class="fixed inset-0 z-40 flex items-center justify-center bg-black/75 p-4 backdrop-blur-md"
    @click.self="close"
  >
    <div
      class="relative flex max-h-[92vh] w-[95vw] max-w-[1040px] flex-col overflow-hidden rounded-xl border border-white/10 bg-[#0f1422] shadow-2xl"
      role="dialog"
      aria-modal="true"
      :aria-label="t('add.title')"
    >
      <!-- header -->
      <div class="flex items-start justify-between border-b border-white/10 bg-[#131929] px-6 py-4">
        <div class="flex items-center gap-3">
          <div
            class="flex h-9 w-9 items-center justify-center rounded-lg border border-primary/30 bg-primary/20 text-primary"
          >
            <span class="material-symbols-outlined text-xl">phonelink_setup</span>
          </div>
          <div>
            <div class="flex items-center gap-2.5">
              <h2 class="text-base font-bold tracking-tight text-white">{{ t('add.title') }}</h2>
              <span
                v-if="adb"
                class="flex items-center gap-1 rounded-full border px-2 py-0.5 font-mono text-[10px]"
                :class="
                  adb.running
                    ? 'border-accent-success/30 bg-accent-success/15 text-accent-success'
                    : 'border-red-500/30 bg-red-500/15 text-red-400'
                "
              >
                <span
                  class="h-1.5 w-1.5 rounded-full"
                  :class="adb.running ? 'animate-pulse bg-accent-success' : 'bg-red-500'"
                ></span>
                {{ t('add.adbService', { state: adb.running ? t('add.adbRunning') : t('add.adbStopped'), address: adb.host + ':' + adb.port }) }}
              </span>
            </div>
            <p class="mt-0.5 text-xs text-slate-400">{{ t('add.subtitle') }}</p>
          </div>
        </div>
        <button
          class="rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-white/10 hover:text-white"
          :title="t('add.closeTitle')"
          @click="close"
        >
          <span class="material-symbols-outlined text-xl">close</span>
        </button>
      </div>

      <!-- tabs -->
      <div class="flex items-center gap-1 overflow-x-auto border-b border-white/10 bg-[#131929] px-6 text-xs font-semibold">
        <button
          v-for="tb in tabs"
          :key="tb.id"
          class="flex shrink-0 items-center gap-1.5 border-b-2 px-3.5 py-3 whitespace-nowrap transition-all"
          :class="
            tab === tb.id
              ? 'border-primary bg-white/5 font-bold text-white'
              : 'border-transparent text-slate-400 hover:bg-white/5 hover:text-slate-200'
          "
          @click="tab = tb.id"
        >
          <span class="material-symbols-outlined text-base" :class="{ 'text-primary': tab === tb.id }">{{
            tb.icon
          }}</span>
          {{ tb.label }}
          <span v-if="tb.hint" class="rounded bg-white/10 px-1.5 py-px font-mono text-[9px] text-slate-400">{{
            tb.hint
          }}</span>
          <span
            v-if="tb.id === 'discover' && connectServices.length"
            class="rounded bg-accent-success/20 px-1.5 py-px font-mono text-[9px] font-bold text-accent-success"
            >{{ t('add.deviceCount', { n: connectServices.length }, connectServices.length) }}</span
          >
        </button>
      </div>

      <!-- body -->
      <div class="custom-scrollbar flex-1 space-y-4 overflow-y-auto bg-[#0f1422] p-6">
        <div class="grid grid-cols-1 items-start gap-6 md:grid-cols-12">
          <!-- main column -->
          <div class="md:col-span-7">
            <!-- direct -->
            <form v-if="tab === 'direct'" :class="[cardClass, 'space-y-5']" @submit.prevent="submit">
              <div class="flex items-center justify-between border-b border-white/5 pb-3">
                <div class="flex items-center gap-2">
                  <span class="material-symbols-outlined text-xl text-primary">cable</span>
                  <span class="text-sm font-bold tracking-wide whitespace-nowrap text-white">{{ t('add.directTitle') }}</span>
                </div>
                <span
                  class="flex items-center gap-1 rounded border px-2.5 py-1 font-mono text-[10px]"
                  :class="probeClass[probe.state]"
                >
                  <span
                    class="material-symbols-outlined text-xs"
                    :class="{ 'animate-spin': probe.state === 'checking' }"
                    >{{ probeIcon[probe.state] }}</span
                  >{{ probe.state === 'idle' ? t('add.probeIdle') : probe.text }}
                </span>
              </div>

              <div class="flex flex-col gap-1.5">
                <label :class="labelClass"
                  ><span>{{ t('add.ipLabel') }} <span class="text-red-400">*</span></span>
                  <span class="font-mono text-[10px] text-slate-500">{{ t('add.ipHint') }}</span></label
                >
                <div class="relative flex items-center">
                  <span
                    class="material-symbols-outlined pointer-events-none absolute left-3 text-base text-slate-500"
                    >router</span
                  >
                  <input
                    ref="ipInput"
                    v-model="ip"
                    :class="[inputClass, 'pr-24 pl-10', ip && !ipValid ? 'ring-1 ring-red-500/70' : '']"
                    placeholder="192.168.1.xxx"
                    inputmode="decimal"
                    autocomplete="off"
                    spellcheck="false"
                  />
                  <button
                    type="button"
                    class="absolute right-1.5 flex items-center gap-1.5 rounded bg-white/10 px-3 py-1.5 text-xs font-semibold text-slate-200 transition-colors hover:bg-white/20 disabled:opacity-40"
                    :disabled="!ipValid || !portValid || probe.state === 'checking'"
                    @click="runProbe"
                  >
                    <span class="material-symbols-outlined text-sm">network_ping</span>{{ t('add.probe') }}
                  </button>
                </div>
                <span v-if="ip && !ipValid" class="text-[10px] text-red-400">{{ t('add.ipInvalid') }}</span>
              </div>

              <div class="grid grid-cols-2 gap-4">
                <div class="flex flex-col gap-1.5">
                  <label :class="labelClass">{{ t('add.portLabel') }} <span class="text-red-400">*</span></label>
                  <div class="relative">
                    <input
                      ref="portInput"
                      v-model="port"
                      :class="[inputClass, port && !portValid ? 'ring-1 ring-red-500/70' : '']"
                      placeholder="5555"
                      inputmode="numeric"
                      maxlength="5"
                    />
                    <span
                      class="material-symbols-outlined pointer-events-none absolute top-1/2 right-2.5 -translate-y-1/2 text-base text-slate-500"
                      >tag</span
                    >
                  </div>
                  <div class="mt-1 flex items-center gap-1.5">
                    <button
                      v-for="p in ['5555', '5554']"
                      :key="p"
                      type="button"
                      class="rounded px-2.5 py-1 font-mono text-xs transition-colors"
                      :class="
                        port === p
                          ? 'border border-primary/30 bg-primary/20 font-semibold text-blue-400'
                          : 'bg-white/5 text-slate-400 hover:bg-white/10'
                      "
                      @click="usePort(p)"
                    >
                      {{ p }}
                    </button>
                    <button
                      type="button"
                      class="rounded px-2.5 py-1 text-xs transition-colors"
                      :class="
                        port !== '5555' && port !== '5554'
                          ? 'border border-primary/30 bg-primary/20 font-semibold text-blue-400'
                          : 'bg-white/5 text-slate-400 hover:bg-white/10'
                      "
                      @click="customPort"
                    >
                      {{ t('add.customPort') }}
                    </button>
                  </div>
                </div>

                <div class="flex flex-col gap-1.5">
                  <label :class="labelClass">{{ t('add.assignGroup') }}</label>
                  <select
                    v-model="groupId"
                    class="w-full rounded-lg border border-white/10 bg-white/5 px-3 py-2.5 text-xs font-medium text-slate-200 outline-none focus:ring-1 focus:ring-primary"
                  >
                    <option value="">{{ t('sidebar.ungrouped') }}</option>
                    <option v-for="g in groupOptions" :key="g.id" :value="g.id">{{ g.label }}</option>
                  </select>
                  <span class="mt-1 truncate text-[10px] text-slate-500">{{ t('add.assignGroupHint') }}</span>
                </div>
              </div>

              <div class="flex items-center gap-1.5 border-t border-white/5 pt-3 text-xs text-slate-400">
                <span class="material-symbols-outlined text-base text-slate-500">security</span>
                {{ t('add.rsaNote') }}
              </div>
              <button type="submit" class="hidden"></button>
            </form>

            <!-- pair -->
            <form v-else-if="tab === 'pair'" :class="[cardClass, 'space-y-5']" @submit.prevent="submit">
              <div class="flex items-center gap-2 border-b border-white/5 pb-3">
                <span class="material-symbols-outlined text-xl text-primary">settings_remote</span>
                <span class="text-sm font-bold tracking-wide text-white">{{ t('add.pairTitle') }}</span>
              </div>

              <div v-if="pairingServices.length" class="flex flex-wrap items-center gap-2 text-xs">
                <span class="text-slate-400">{{ t('add.pairingDetected') }}</span>
                <button
                  v-for="s in pairingServices"
                  :key="s.address"
                  type="button"
                  class="flex items-center gap-1 rounded border border-primary/30 bg-primary/10 px-2 py-1 font-mono text-[11px] text-blue-300 hover:bg-primary/20"
                  @click="pairAddress = s.address"
                >
                  <span class="material-symbols-outlined text-sm">bolt</span>{{ s.address }}
                </button>
              </div>

              <div class="grid grid-cols-2 gap-4">
                <div class="flex flex-col gap-1.5">
                  <label :class="labelClass"
                    ><span>{{ t('add.pairAddress') }} <span class="text-red-400">*</span></span>
                    <span class="font-mono text-[10px] text-slate-500">{{ t('add.pairAddressHint') }}</span></label
                  >
                  <input
                    v-model="pairAddress"
                    :class="[inputClass, pairAddress && !pairAddressValid ? 'ring-1 ring-red-500/70' : '']"
                    placeholder="192.168.1.20:37041"
                    autocomplete="off"
                    spellcheck="false"
                  />
                </div>
                <div class="flex flex-col gap-1.5">
                  <label :class="labelClass"
                    ><span>{{ t('add.pairCode') }} <span class="text-red-400">*</span></span></label
                  >
                  <input
                    v-model="pairCode"
                    :class="[inputClass, 'tracking-[0.3em]']"
                    placeholder="123456"
                    inputmode="numeric"
                    maxlength="6"
                    autocomplete="off"
                  />
                </div>
              </div>

              <div class="grid grid-cols-2 gap-4">
                <div class="flex flex-col gap-1.5">
                  <label :class="labelClass"
                    ><span>{{ t('add.connectPort') }}</span
                    ><span class="font-mono text-[10px] text-slate-500">{{ t('add.connectPortHint') }}</span></label
                  >
                  <input
                    v-model="pairConnectPort"
                    :class="[inputClass, !pairConnectPortValid ? 'ring-1 ring-red-500/70' : '']"
                    :placeholder="t('add.connectPortPlaceholder')"
                    inputmode="numeric"
                    maxlength="5"
                  />
                </div>
                <div class="flex flex-col gap-1.5">
                  <label :class="labelClass">{{ t('add.assignGroup') }}</label>
                  <select
                    v-model="groupId"
                    class="w-full rounded-lg border border-white/10 bg-white/5 px-3 py-2.5 text-xs font-medium text-slate-200 outline-none focus:ring-1 focus:ring-primary"
                  >
                    <option value="">{{ t('sidebar.ungrouped') }}</option>
                    <option v-for="g in groupOptions" :key="g.id" :value="g.id">{{ g.label }}</option>
                  </select>
                </div>
              </div>
              <button type="submit" class="hidden"></button>
            </form>

            <!-- discover -->
            <div v-else-if="tab === 'discover'" :class="[cardClass, 'space-y-4']">
              <div class="flex items-center justify-between border-b border-white/5 pb-3">
                <div class="flex items-center gap-2">
                  <span class="material-symbols-outlined text-xl text-primary">radar</span>
                  <span class="text-sm font-bold tracking-wide text-white">{{ t('add.discoveredTitle') }}</span>
                </div>
                <div class="flex items-center gap-2">
                  <button
                    v-if="connectServices.length"
                    class="rounded px-2.5 py-1 text-xs text-slate-300 hover:bg-white/10"
                    @click="toggleAllPicked"
                  >
                    {{ picked.size === connectServices.length ? t('toolbar.deselectAll') : t('toolbar.selectAll') }}
                  </button>
                  <button
                    class="flex items-center gap-1 rounded bg-white/10 px-2.5 py-1 text-xs font-semibold text-slate-200 hover:bg-white/20 disabled:opacity-50"
                    :disabled="scanning"
                    @click="scan"
                  >
                    <span class="material-symbols-outlined text-sm" :class="{ 'animate-spin': scanning }"
                      >refresh</span
                    >{{ scanning ? t('add.scanning') : t('add.rescan') }}
                  </button>
                </div>
              </div>

              <div v-if="!connectServices.length" class="flex flex-col items-center gap-2 py-10 text-slate-500">
                <span class="material-symbols-outlined text-4xl" :class="{ 'animate-pulse': scanning }">radar</span>
                <span class="text-xs">{{ scanning ? t('add.scanningLan') : t('add.noneFound') }}</span>
              </div>
              <ul v-else class="space-y-2">
                <li
                  v-for="s in connectServices"
                  :key="s.address"
                  class="flex cursor-pointer items-center gap-3 rounded-lg border px-3 py-2.5 transition-colors"
                  :class="
                    picked.has(s.address)
                      ? 'border-primary/40 bg-primary/10'
                      : 'border-white/10 bg-white/5 hover:bg-white/10'
                  "
                  @click="togglePicked(s.address)"
                >
                  <input
                    type="checkbox"
                    class="rounded border-white/20 bg-white/5"
                    :checked="picked.has(s.address)"
                    @click.stop
                    @change="togglePicked(s.address)"
                  />
                  <span class="material-symbols-outlined text-xl text-accent-success">smartphone</span>
                  <div class="min-w-0 flex-1">
                    <div class="truncate text-xs font-semibold text-slate-100">{{ s.name }}</div>
                    <div class="font-mono text-[11px] text-slate-400">{{ s.address }}</div>
                    <div
                      v-if="rowState[s.address] && !rowState[s.address].ok"
                      class="mt-1 text-[11px] leading-relaxed"
                      :class="rowState[s.address].kind === 'auth' ? 'text-amber-300' : 'text-red-400'"
                    >
                      {{ rowState[s.address].text }}
                    </div>
                  </div>
                  <button
                    v-if="rowState[s.address]?.kind === 'auth'"
                    type="button"
                    class="shrink-0 rounded-lg bg-primary px-2.5 py-1.5 text-[11px] font-bold whitespace-nowrap text-white transition-colors hover:bg-blue-700"
                    @click.stop="pairDiscovered(s.address)"
                  >
                    {{ t('add.goPair') }}
                  </button>
                </li>
              </ul>

              <div class="flex items-center gap-2 border-t border-white/5 pt-3">
                <label class="text-xs font-semibold text-slate-300">{{ t('add.assignGroup') }}</label>
                <select
                  v-model="groupId"
                  class="w-56 rounded-lg border border-white/10 bg-white/5 px-3 py-2 text-xs font-medium text-slate-200 outline-none focus:ring-1 focus:ring-primary"
                >
                  <option value="">{{ t('sidebar.ungrouped') }}</option>
                  <option v-for="g in groupOptions" :key="g.id" :value="g.id">{{ g.label }}</option>
                </select>
              </div>
            </div>

            <!-- qr -->
            <div v-else-if="tab === 'qr'" :class="[cardClass, 'space-y-4']">
              <div class="flex items-center justify-between border-b border-white/5 pb-3">
                <div class="flex items-center gap-2">
                  <span class="material-symbols-outlined text-xl text-primary">qr_code_scanner</span>
                  <span class="text-sm font-bold tracking-wide text-white">{{ t('add.tabQr') }}</span>
                </div>
                <button
                  class="flex items-center gap-1 rounded bg-white/10 px-2.5 py-1 text-xs font-semibold text-slate-200 hover:bg-white/20"
                  @click="startQr"
                >
                  <span class="material-symbols-outlined text-sm">refresh</span>{{ t('add.regenerate') }}
                </button>
              </div>
              <div class="flex flex-col items-center gap-4 py-2">
                <div class="relative rounded-xl bg-white p-3">
                  <img v-if="qrImage" :src="qrImage" class="h-60 w-60" :alt="t('add.qrAlt')" />
                  <div v-else class="h-60 w-60"></div>
                  <div
                    v-if="qrState === 'expired' || qrState === 'failed' || qrState === 'pairing' || qrState === 'connecting'"
                    class="absolute inset-0 flex flex-col items-center justify-center gap-2 rounded-xl bg-[#0f1422]/85 text-center text-xs text-slate-200"
                  >
                    <span
                      class="material-symbols-outlined text-3xl"
                      :class="
                        qrState === 'pairing' || qrState === 'connecting'
                          ? 'animate-spin text-primary'
                          : 'text-red-400'
                      "
                      >{{
                        qrState === 'pairing' || qrState === 'connecting' ? 'progress_activity' : 'error'
                      }}</span
                    >
                    {{ qrMessage }}
                  </div>
                </div>
                <div
                  class="flex items-center gap-2 text-xs"
                  :class="qrState === 'failed' || qrState === 'expired' ? 'text-red-300' : 'text-slate-300'"
                >
                  <span
                    v-if="qrState === 'waiting'"
                    class="h-1.5 w-1.5 animate-pulse rounded-full bg-accent-success"
                  ></span>
                  {{ qrMessage }}
                </div>
              </div>
              <div class="flex items-center gap-2 border-t border-white/5 pt-3">
                <label class="text-xs font-semibold text-slate-300">{{ t('add.assignGroup') }}</label>
                <select
                  v-model="groupId"
                  class="w-56 rounded-lg border border-white/10 bg-white/5 px-3 py-2 text-xs font-medium text-slate-200 outline-none focus:ring-1 focus:ring-primary"
                >
                  <option value="">{{ t('sidebar.ungrouped') }}</option>
                  <option v-for="g in groupOptions" :key="g.id" :value="g.id">{{ g.label }}</option>
                </select>
              </div>
            </div>

            <!-- batch -->
            <div v-else :class="[cardClass, 'space-y-4']">
              <div class="flex items-center justify-between border-b border-white/5 pb-3">
                <div class="flex items-center gap-2">
                  <span class="material-symbols-outlined text-xl text-primary">playlist_add</span>
                  <span class="text-sm font-bold tracking-wide text-white">{{ t('add.batchTitle') }}</span>
                </div>
                <span class="font-mono text-[10px] text-slate-400">
                  {{ t('add.valid') }} <span class="text-accent-success">{{ batch.targets.length }}</span>
                  <template v-if="batch.invalid.length">
                    · {{ t('add.invalid') }} <span class="text-red-400">{{ batch.invalid.length }}</span></template
                  >
                </span>
              </div>
              <textarea
                v-model="batchText"
                rows="7"
                :class="[inputClass, 'resize-none leading-relaxed']"
                placeholder="192.168.1.101&#10;192.168.1.102:5556&#10;192.168.1.110-130"
                spellcheck="false"
                :disabled="busy"
              ></textarea>
              <p v-if="batch.invalid.length" class="truncate text-[11px] text-red-400">
                {{ t('add.unrecognized') }} {{ batch.invalid.slice(0, 5).join(t('add.listSeparator')) }}{{ batch.invalid.length > 5 ? ' …' : '' }}
              </p>

              <ul v-if="batchRows.length" class="custom-scrollbar max-h-40 space-y-1 overflow-y-auto pr-1">
                <li
                  v-for="r in batchRows"
                  :key="r.address"
                  class="flex items-center gap-2 rounded bg-white/5 px-2.5 py-1.5 text-[11px]"
                >
                  <span
                    class="material-symbols-outlined text-sm"
                    :class="{
                      'text-slate-500': r.state === 'pending',
                      'animate-spin text-primary': r.state === 'running',
                      'text-accent-success': r.state === 'ok',
                      'text-red-400': r.state === 'fail'
                    }"
                    >{{
                      r.state === 'ok'
                        ? 'check_circle'
                        : r.state === 'fail'
                          ? 'error'
                          : r.state === 'running'
                            ? 'progress_activity'
                            : 'schedule'
                    }}</span
                  >
                  <span class="font-mono text-slate-200">{{ r.address }}</span>
                  <span class="truncate text-slate-500">{{ r.message }}</span>
                </li>
              </ul>

              <div class="flex items-center gap-2 border-t border-white/5 pt-3">
                <label class="text-xs font-semibold text-slate-300">{{ t('add.assignGroup') }}</label>
                <select
                  v-model="groupId"
                  class="w-56 rounded-lg border border-white/10 bg-white/5 px-3 py-2 text-xs font-medium text-slate-200 outline-none focus:ring-1 focus:ring-primary"
                >
                  <option value="">{{ t('sidebar.ungrouped') }}</option>
                  <option v-for="g in groupOptions" :key="g.id" :value="g.id">{{ g.label }}</option>
                </select>
              </div>
            </div>
          </div>

          <!-- side column -->
          <div class="flex flex-col gap-4 md:col-span-5">
            <div class="space-y-3 rounded-xl border border-white/10 bg-[#131929] p-5 shadow-lg">
              <div class="flex items-center gap-2 border-b border-white/5 pb-2.5 text-xs font-bold text-slate-200">
                <span class="material-symbols-outlined text-base text-primary">tips_and_updates</span>
                <span>{{ t('add.guide', { name: tabs.find((tb) => tb.id === tab)?.label ?? '' }) }}</span>
              </div>
              <ul class="space-y-2 text-xs text-slate-400">
                <li v-for="tip in tips[tab]" :key="tip" class="flex items-start gap-2">
                  <span class="material-symbols-outlined mt-0.5 text-sm text-blue-400">check_circle</span>
                  <span>{{ tip }}</span>
                </li>
              </ul>
            </div>

            <div
              v-if="tab !== 'discover' && connectServices.length"
              class="flex items-center justify-between gap-3 rounded-xl border border-primary/20 bg-primary/10 p-4 text-xs"
            >
              <div class="flex items-center gap-2.5">
                <span class="material-symbols-outlined text-lg text-blue-400">radar</span>
                <div>
                  <div class="font-semibold text-slate-200">
                    {{ t('add.foundBanner', { n: connectServices.length }, connectServices.length) }}
                  </div>
                  <div class="text-[11px] text-slate-400">{{ t('add.foundBannerHint') }}</div>
                </div>
              </div>
              <button
                class="rounded-lg bg-primary px-3 py-1.5 font-bold whitespace-nowrap text-white transition-colors hover:bg-blue-700"
                @click="tab = 'discover'"
              >
                {{ t('add.viewDiscovered') }}
              </button>
            </div>
          </div>
        </div>

        <div
          v-if="feedback"
          class="flex items-start gap-2 rounded-lg border px-3.5 py-2.5 text-xs"
          :class="feedbackClass[feedback.kind]"
        >
          <span
            class="material-symbols-outlined mt-px text-base"
            :class="{ 'animate-spin': feedback.kind === 'info' && busy }"
            >{{
              feedback.kind === 'error' ? 'error' : feedback.kind === 'success' ? 'check_circle' : 'progress_activity'
            }}</span
          >
          <span class="break-all whitespace-pre-line">{{ feedback.text }}</span>
        </div>

        <div v-if="showHelp" class="rounded-lg border border-white/10 bg-white/5 p-4">
          <div class="mb-2 text-xs font-bold text-slate-200">{{ t('add.helpTitle') }}</div>
          <ul class="list-disc space-y-1.5 pl-4 text-xs text-slate-400">
            <li v-for="h in helpItems" :key="h">{{ h }}</li>
          </ul>
        </div>
      </div>

      <!-- footer -->
      <div class="flex items-center justify-between border-t border-white/10 bg-[#131929] px-6 py-3.5">
        <button
          class="flex items-center gap-1 text-xs text-slate-400 transition-colors hover:text-primary"
          @click="showHelp = !showHelp"
        >
          <span class="material-symbols-outlined text-sm">help_outline</span>{{ t('add.helpTitle') }}
        </button>
        <div class="flex items-center gap-2.5">
          <button
            class="rounded-lg border border-white/10 bg-white/5 px-4 py-2 text-xs font-semibold text-slate-300 transition-colors hover:bg-white/10"
            @click="close"
          >
            {{ t('common.cancel') }}
          </button>
          <button
            v-if="tab !== 'qr'"
            class="flex items-center gap-1.5 rounded-lg bg-primary px-4 py-2 text-xs font-bold text-white shadow-lg shadow-primary/20 transition-all hover:bg-blue-700 active:scale-95 disabled:cursor-not-allowed disabled:opacity-40 disabled:active:scale-100"
            :disabled="!canSubmit"
            @click="submit"
          >
            <span class="material-symbols-outlined text-sm" :class="{ 'animate-spin': busy }">{{
              busy ? 'progress_activity' : 'bolt'
            }}</span>
            {{ busy ? t('add.processing') : submitLabel }}
          </button>
        </div>
      </div>
    </div>
  </div>
</template>
