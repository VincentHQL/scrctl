<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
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
const probe = ref<Probe>({ state: 'idle', text: '未探测' })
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
const cardClass = 'rounded-xl border border-white/10 bg-[#141720] p-6 shadow-lg'
const labelClass = 'flex items-center justify-between text-xs font-semibold text-slate-300'

const tabs: { id: Tab; icon: string; label: string; hint?: string }[] = [
  { id: 'direct', icon: 'wifi', label: '无线直连(TCP/IP)' },
  { id: 'pair', icon: 'settings_remote', label: '无线调试', hint: 'Android 11+' },
  { id: 'discover', icon: 'radar', label: '局域网发现' },
  { id: 'qr', icon: 'qr_code_scanner', label: '扫码配对', hint: 'Android 11+' },
  { id: 'batch', icon: 'playlist_add', label: '批量导入' }
]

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
      return '配对并连接'
    case 'discover':
      return `连接选中设备 (${picked.value.size})`
    case 'batch':
      return `批量连接 (${batch.value.targets.length})`
    default:
      return '测试并连接'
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
  probe.value = { state: 'idle', text: '未探测' }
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
  probe.value = { state: 'idle', text: '未探测' }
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
    probe.value = { state: 'fail', text: '地址或端口无效' }
    return
  }
  probe.value = { state: 'checking', text: '探测中…' }
  const result = await window.scrctl.devices.probe(ip.value.trim(), Number(port.value))
  probe.value = result.ok
    ? { state: 'ok', text: `端口可达 ${result.ms}ms` }
    : { state: 'fail', text: result.message === 'timeout' ? '连接超时' : `无法连通 (${result.message})` }
}

async function submitDirect(): Promise<void> {
  feedback.value = { kind: 'info', text: `正在连接 ${directAddress.value} …` }
  const result = await connect(directAddress.value)
  if (result.ok) finish(`已连接 ${directAddress.value}`)
  else feedback.value = { kind: 'error', text: result.message || '连接失败' }
}

async function submitPair(): Promise<void> {
  const address = pairAddress.value.trim()
  feedback.value = { kind: 'info', text: `正在与 ${address} 配对 …` }
  const paired = await window.scrctl.devices.pair(address, pairCode.value.trim())
  if (!paired.ok) {
    feedback.value = { kind: 'error', text: paired.message || '配对失败,请确认配对码仍然有效' }
    return
  }
  const host = hostOf(address)
  let target = pairConnectPort.value.trim() ? `${host}:${pairConnectPort.value.trim()}` : ''
  if (!target) {
    feedback.value = { kind: 'info', text: '配对成功,正在查找设备的连接端口 …' }
    for (let i = 0; i < 5 && !target; i++) {
      await scan()
      target = connectServices.value.find((s) => hostOf(s.address) === host)?.address ?? ''
      if (!target) await sleep(1000)
    }
  }
  if (!target) {
    feedback.value = {
      kind: 'error',
      text: '配对成功,但没有发现连接端口。请在「连接端口」中填入设备「无线调试」页面显示的端口后重试。'
    }
    return
  }
  const result = await connect(target)
  if (result.ok) finish(`已配对并连接 ${target}`)
  else feedback.value = { kind: 'error', text: result.message || '连接失败' }
}

/** Why a discovered device could not be connected. */
type FailKind = 'net' | 'auth'
type RowState = { ok: boolean; kind?: FailKind; text: string }
const rowState = ref<Record<string, RowState>>({})

function netMessage(code: string): string {
  if (code === 'timeout') return '连接超时:设备可能处于休眠,或不在本机所在的网段'
  return `网络不可达 (${code}):确认设备与本机在同一网段;macOS 需在「系统设置 → 隐私与安全性 → 本地网络」中允许本应用`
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
  if (result.ok) return { ok: true, text: '已连接' }
  return {
    ok: false,
    kind: 'auth',
    text: `端口可达但 ADB 认证失败(通常是设备尚未与本机配对)。原始信息: ${result.message || '无'}`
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
    feedback.value = { kind: 'info', text: `正在连接 ${i + 1}/${addresses.length}: ${address}` }
    const state = await connectDiscovered(address)
    rowState.value = { ...rowState.value, [address]: state }
    if (state.ok) ok++
    else failures.push(`${address}: ${state.text}`)
  }
  if (!failures.length) finish(`已连接 ${ok} 台设备`)
  else feedback.value = { kind: 'error', text: `成功 ${ok} 台,失败 ${failures.length} 台。\n${failures.join('\n')}` }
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
        row.message = reachable.message === 'timeout' ? '连接超时' : `无法连通 (${reachable.message})`
        continue
      }
      const result = await connect(row.address)
      row.state = result.ok ? 'ok' : 'fail'
      row.message = result.ok ? '已连接' : result.message || '失败'
    }
  }
  await Promise.all(Array.from({ length: Math.min(6, rows.length) }, worker))
  const ok = rows.filter((r) => r.state === 'ok').length
  if (ok === rows.length) finish(`已连接 ${ok} 台设备`)
  else feedback.value = { kind: 'error', text: `成功 ${ok} 台,失败 ${rows.length - ok} 台,可修改后重试` }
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
  qrMessage.value = '等待手机扫描二维码 …'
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
      qrMessage.value = '二维码已过期,请重新生成'
      return
    }
    await scan()
    pairing = pairingServices.value.find((s) => s.name === name)
    if (!pairing) await sleep(1500)
  }
  if (!alive() || !pairing) return

  qrState.value = 'pairing'
  qrMessage.value = '已扫描,正在配对 …'
  const paired = await window.scrctl.devices.pair(pairing.address, password)
  if (!alive()) return
  if (!paired.ok) {
    qrState.value = 'failed'
    qrMessage.value = paired.message || '配对失败,请重新生成二维码'
    return
  }

  qrState.value = 'connecting'
  qrMessage.value = '配对成功,正在连接 …'
  const host = hostOf(pairing.address)
  for (let i = 0; i < 10 && alive(); i++) {
    await scan()
    const target = connectServices.value.find((s) => hostOf(s.address) === host)
    if (target) {
      const result = await connect(target.address)
      if (!alive()) return
      if (result.ok) {
        qrState.value = 'done'
        finish(`已配对并连接 ${target.address}`)
      } else {
        qrState.value = 'failed'
        qrMessage.value = result.message || '连接失败'
      }
      return
    }
    await sleep(1000)
  }
  if (alive()) {
    qrState.value = 'failed'
    qrMessage.value = '配对成功,但没有发现设备的连接端口。请在「无线调试」页签手动输入。'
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

const tips: Record<Tab, string[]> = {
  direct: [
    '确保手机与本机处于同一局域网 Wi-Fi / VLAN 子网。',
    '手机已开启「开发者选项」并启用「USB 调试」。旧版本 Android 需先用 USB 连接并执行 adb tcpip 5555 开启 TCP/IP 模式。',
    '首次连接时,请在手机弹出的授权窗口中勾选「一律允许」。'
  ],
  pair: [
    '手机进入「开发者选项 → 无线调试」,开启后点击「使用配对码配对设备」。',
    '填入弹窗里显示的「IP 地址和端口」与 6 位配对码。配对端口与连接端口不同,通常每次都会变化。',
    '配对成功后会自动发现连接端口,也可以手动填写「无线调试」页面主界面显示的端口。'
  ],
  discover: [
    '设备需开启「无线调试」,并与本机处于同一局域网,通过 mDNS 自动发现。',
    '列表每 8 秒自动刷新。未出现设备时,请检查路由器是否屏蔽了组播 (mDNS) 流量。',
    '发现只代表设备开着无线调试,不代表已与本机配对。未配对的设备连接会失败,点「去配对」即可跳转。'
  ],
  qr: [
    '手机进入「开发者选项 → 无线调试」,点击「使用二维码配对设备」。',
    '扫描左侧二维码,配对与连接会自动完成,无需输入 IP 和配对码。',
    '二维码 2 分钟内有效,每次打开页签都会生成新的二维码。'
  ],
  batch: [
    '每行一个设备,支持 IP、IP:端口,以及最后一段的范围写法 192.168.1.100-120。',
    '未写端口时默认使用 5555。重复地址会自动去重,一次最多 256 台。',
    '这里连接的设备需要已授权过本机的调试密钥,或已开启免授权的 TCP/IP 模式。'
  ]
}

const helpItems = [
  'ADB 服务显示「未运行」:检查 adb 是否已安装,或设置环境变量 ADB_PATH 后重启应用。',
  '连接超时:确认设备与本机在同一网段,设备未休眠,防火墙未拦截 adb 端口。',
  'failed to authenticate / unauthorized:在手机上点击「允许 USB 调试」,或撤销 USB 调试授权后重试。',
  '局域网发现到但连接失败(端口可达):设备尚未与本机配对。在手机「无线调试」中点「使用配对码配对设备」,再到「无线调试」页签配对。',
  '网络不可达 (No route to host / EHOSTUNREACH):macOS 请在「系统设置 → 隐私与安全性 → 本地网络」中允许本应用;同时确认设备与本机在同一网段、没有开启 VPN 代理拦截局域网。',
  'Connection refused:设备未开启 TCP/IP 模式,请先用 USB 执行 adb tcpip 5555,或改用「无线调试」。'
]
</script>

<template>
  <div
    v-if="ui.addDeviceOpen"
    class="fixed inset-0 z-40 flex items-center justify-center bg-black/60 p-4 backdrop-blur-md"
    @click.self="close"
  >
    <div
      class="relative flex max-h-[92vh] w-[95vw] max-w-[1040px] flex-col overflow-hidden rounded-2xl border border-white/10 bg-[#10131a] shadow-2xl shadow-black/80"
      role="dialog"
      aria-modal="true"
      aria-label="添加新设备"
    >
      <!-- header -->
      <div class="flex items-start justify-between border-b border-white/10 bg-[#191c22]/80 px-6 py-4">
        <div class="flex items-center gap-3">
          <div
            class="flex h-9 w-9 items-center justify-center rounded-lg border border-primary/30 bg-primary/20 text-primary"
          >
            <span class="material-symbols-outlined text-xl">phonelink_setup</span>
          </div>
          <div>
            <div class="flex items-center gap-2.5">
              <h2 class="text-base font-bold tracking-tight text-white">添加新设备</h2>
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
                ADB服务: {{ adb.running ? '运行中' : '未运行' }} ({{ adb.port }})
              </span>
            </div>
            <p class="mt-0.5 text-xs text-slate-400">支持局域网自动发现、TCP/IP直连、无线扫码配对及批量导入</p>
          </div>
        </div>
        <button
          class="rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-white/10 hover:text-white"
          title="关闭 (Esc)"
          @click="close"
        >
          <span class="material-symbols-outlined text-xl">close</span>
        </button>
      </div>

      <!-- tabs -->
      <div class="flex items-center gap-1 overflow-x-auto border-b border-white/10 bg-[#141720] px-6 text-xs font-semibold">
        <button
          v-for="t in tabs"
          :key="t.id"
          class="flex shrink-0 items-center gap-1.5 border-b-2 px-3.5 py-3 whitespace-nowrap transition-all"
          :class="
            tab === t.id
              ? 'border-primary bg-white/5 font-bold text-white'
              : 'border-transparent text-slate-400 hover:bg-white/5 hover:text-slate-200'
          "
          @click="tab = t.id"
        >
          <span class="material-symbols-outlined text-base" :class="{ 'text-primary': tab === t.id }">{{
            t.icon
          }}</span>
          {{ t.label }}
          <span v-if="t.hint" class="rounded bg-white/10 px-1.5 py-px font-mono text-[9px] text-slate-400">{{
            t.hint
          }}</span>
          <span
            v-if="t.id === 'discover' && connectServices.length"
            class="rounded bg-accent-success/20 px-1.5 py-px font-mono text-[9px] font-bold text-accent-success"
            >{{ connectServices.length }}台</span
          >
        </button>
      </div>

      <!-- body -->
      <div class="custom-scrollbar flex-1 space-y-4 overflow-y-auto bg-[#10131a] p-6">
        <div class="grid grid-cols-1 items-start gap-6 md:grid-cols-12">
          <!-- main column -->
          <div class="md:col-span-7">
            <!-- direct -->
            <form v-if="tab === 'direct'" :class="[cardClass, 'space-y-5']" @submit.prevent="submit">
              <div class="flex items-center justify-between border-b border-white/5 pb-3">
                <div class="flex items-center gap-2">
                  <span class="material-symbols-outlined text-xl text-primary">cable</span>
                  <span class="text-sm font-bold tracking-wide whitespace-nowrap text-white">直接连接参数</span>
                </div>
                <span
                  class="flex items-center gap-1 rounded border px-2.5 py-1 font-mono text-[10px]"
                  :class="probeClass[probe.state]"
                >
                  <span
                    class="material-symbols-outlined text-xs"
                    :class="{ 'animate-spin': probe.state === 'checking' }"
                    >{{ probeIcon[probe.state] }}</span
                  >{{ probe.text }}
                </span>
              </div>

              <div class="flex flex-col gap-1.5">
                <label :class="labelClass"
                  ><span>设备 IP 地址 (IPv4) <span class="text-red-400">*</span></span>
                  <span class="font-mono text-[10px] text-slate-500">局域网静态或 DHCP 分配 IP</span></label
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
                    <span class="material-symbols-outlined text-sm">network_ping</span>探测
                  </button>
                </div>
                <span v-if="ip && !ipValid" class="text-[10px] text-red-400">请输入有效的 IPv4 地址</span>
              </div>

              <div class="grid grid-cols-2 gap-4">
                <div class="flex flex-col gap-1.5">
                  <label :class="labelClass">ADB 调试端口 <span class="text-red-400">*</span></label>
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
                      自定义
                    </button>
                  </div>
                </div>

                <div class="flex flex-col gap-1.5">
                  <label :class="labelClass">分配至设备分组</label>
                  <select
                    v-model="groupId"
                    class="w-full rounded-lg border border-white/10 bg-white/5 px-3 py-2.5 text-xs font-medium text-slate-200 outline-none focus:ring-1 focus:ring-primary"
                  >
                    <option value="">未分组设备</option>
                    <option v-for="g in groupOptions" :key="g.id" :value="g.id">{{ g.label }}</option>
                  </select>
                  <span class="mt-1 truncate text-[10px] text-slate-500">连接成功后自动归入该分组</span>
                </div>
              </div>

              <div class="flex items-center gap-1.5 border-t border-white/5 pt-3 text-xs text-slate-400">
                <span class="material-symbols-outlined text-base text-slate-500">security</span>
                首次连接需在手机上授权本机的 RSA 调试密钥
              </div>
              <button type="submit" class="hidden"></button>
            </form>

            <!-- pair -->
            <form v-else-if="tab === 'pair'" :class="[cardClass, 'space-y-5']" @submit.prevent="submit">
              <div class="flex items-center gap-2 border-b border-white/5 pb-3">
                <span class="material-symbols-outlined text-xl text-primary">settings_remote</span>
                <span class="text-sm font-bold tracking-wide text-white">无线调试配对 (Android 11+)</span>
              </div>

              <div v-if="pairingServices.length" class="flex flex-wrap items-center gap-2 text-xs">
                <span class="text-slate-400">检测到正在配对的设备:</span>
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
                    ><span>配对地址 <span class="text-red-400">*</span></span>
                    <span class="font-mono text-[10px] text-slate-500">IP:配对端口</span></label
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
                    ><span>6 位配对码 <span class="text-red-400">*</span></span></label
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
                    ><span>连接端口</span
                    ><span class="font-mono text-[10px] text-slate-500">可留空,自动发现</span></label
                  >
                  <input
                    v-model="pairConnectPort"
                    :class="[inputClass, !pairConnectPortValid ? 'ring-1 ring-red-500/70' : '']"
                    placeholder="无线调试页面显示的端口"
                    inputmode="numeric"
                    maxlength="5"
                  />
                </div>
                <div class="flex flex-col gap-1.5">
                  <label :class="labelClass">分配至设备分组</label>
                  <select
                    v-model="groupId"
                    class="w-full rounded-lg border border-white/10 bg-white/5 px-3 py-2.5 text-xs font-medium text-slate-200 outline-none focus:ring-1 focus:ring-primary"
                  >
                    <option value="">未分组设备</option>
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
                  <span class="text-sm font-bold tracking-wide text-white">局域网发现的设备</span>
                </div>
                <div class="flex items-center gap-2">
                  <button
                    v-if="connectServices.length"
                    class="rounded px-2.5 py-1 text-xs text-slate-300 hover:bg-white/10"
                    @click="toggleAllPicked"
                  >
                    {{ picked.size === connectServices.length ? '取消全选' : '全选' }}
                  </button>
                  <button
                    class="flex items-center gap-1 rounded bg-white/10 px-2.5 py-1 text-xs font-semibold text-slate-200 hover:bg-white/20 disabled:opacity-50"
                    :disabled="scanning"
                    @click="scan"
                  >
                    <span class="material-symbols-outlined text-sm" :class="{ 'animate-spin': scanning }"
                      >refresh</span
                    >{{ scanning ? '扫描中' : '重新扫描' }}
                  </button>
                </div>
              </div>

              <div v-if="!connectServices.length" class="flex flex-col items-center gap-2 py-10 text-slate-500">
                <span class="material-symbols-outlined text-4xl" :class="{ 'animate-pulse': scanning }">radar</span>
                <span class="text-xs">{{ scanning ? '正在扫描局域网 …' : '没有发现已开启无线调试的设备' }}</span>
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
                    去配对
                  </button>
                </li>
              </ul>

              <div class="flex items-center gap-2 border-t border-white/5 pt-3">
                <label class="text-xs font-semibold text-slate-300">分配至设备分组</label>
                <select
                  v-model="groupId"
                  class="w-56 rounded-lg border border-white/10 bg-white/5 px-3 py-2 text-xs font-medium text-slate-200 outline-none focus:ring-1 focus:ring-primary"
                >
                  <option value="">未分组设备</option>
                  <option v-for="g in groupOptions" :key="g.id" :value="g.id">{{ g.label }}</option>
                </select>
              </div>
            </div>

            <!-- qr -->
            <div v-else-if="tab === 'qr'" :class="[cardClass, 'space-y-4']">
              <div class="flex items-center justify-between border-b border-white/5 pb-3">
                <div class="flex items-center gap-2">
                  <span class="material-symbols-outlined text-xl text-primary">qr_code_scanner</span>
                  <span class="text-sm font-bold tracking-wide text-white">扫码配对</span>
                </div>
                <button
                  class="flex items-center gap-1 rounded bg-white/10 px-2.5 py-1 text-xs font-semibold text-slate-200 hover:bg-white/20"
                  @click="startQr"
                >
                  <span class="material-symbols-outlined text-sm">refresh</span>重新生成
                </button>
              </div>
              <div class="flex flex-col items-center gap-4 py-2">
                <div class="relative rounded-xl bg-white p-3">
                  <img v-if="qrImage" :src="qrImage" class="h-60 w-60" alt="ADB 无线配对二维码" />
                  <div v-else class="h-60 w-60"></div>
                  <div
                    v-if="qrState === 'expired' || qrState === 'failed' || qrState === 'pairing' || qrState === 'connecting'"
                    class="absolute inset-0 flex flex-col items-center justify-center gap-2 rounded-xl bg-[#10131a]/85 text-center text-xs text-slate-200"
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
                <label class="text-xs font-semibold text-slate-300">分配至设备分组</label>
                <select
                  v-model="groupId"
                  class="w-56 rounded-lg border border-white/10 bg-white/5 px-3 py-2 text-xs font-medium text-slate-200 outline-none focus:ring-1 focus:ring-primary"
                >
                  <option value="">未分组设备</option>
                  <option v-for="g in groupOptions" :key="g.id" :value="g.id">{{ g.label }}</option>
                </select>
              </div>
            </div>

            <!-- batch -->
            <div v-else :class="[cardClass, 'space-y-4']">
              <div class="flex items-center justify-between border-b border-white/5 pb-3">
                <div class="flex items-center gap-2">
                  <span class="material-symbols-outlined text-xl text-primary">playlist_add</span>
                  <span class="text-sm font-bold tracking-wide text-white">批量导入设备地址</span>
                </div>
                <span class="font-mono text-[10px] text-slate-400">
                  有效 <span class="text-accent-success">{{ batch.targets.length }}</span>
                  <template v-if="batch.invalid.length">
                    · 无效 <span class="text-red-400">{{ batch.invalid.length }}</span></template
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
                无法识别: {{ batch.invalid.slice(0, 5).join('、') }}{{ batch.invalid.length > 5 ? ' …' : '' }}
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
                <label class="text-xs font-semibold text-slate-300">分配至设备分组</label>
                <select
                  v-model="groupId"
                  class="w-56 rounded-lg border border-white/10 bg-white/5 px-3 py-2 text-xs font-medium text-slate-200 outline-none focus:ring-1 focus:ring-primary"
                >
                  <option value="">未分组设备</option>
                  <option v-for="g in groupOptions" :key="g.id" :value="g.id">{{ g.label }}</option>
                </select>
              </div>
            </div>
          </div>

          <!-- side column -->
          <div class="flex flex-col gap-4 md:col-span-5">
            <div class="space-y-3 rounded-xl border border-white/10 bg-[#141720] p-5 shadow-lg">
              <div class="flex items-center gap-2 border-b border-white/5 pb-2.5 text-xs font-bold text-slate-200">
                <span class="material-symbols-outlined text-base text-primary">tips_and_updates</span>
                <span>{{ tabs.find((t) => t.id === tab)?.label }} · 使用指南</span>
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
                    发现局域网内可连接的设备 ({{ connectServices.length }}台)
                  </div>
                  <div class="text-[11px] text-slate-400">无需手动输入 IP,可一键批量连接</div>
                </div>
              </div>
              <button
                class="rounded-lg bg-primary px-3 py-1.5 font-bold whitespace-nowrap text-white transition-colors hover:bg-blue-700"
                @click="tab = 'discover'"
              >
                查看发现列表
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
          <div class="mb-2 text-xs font-bold text-slate-200">连接失败排查指引</div>
          <ul class="list-disc space-y-1.5 pl-4 text-xs text-slate-400">
            <li v-for="h in helpItems" :key="h">{{ h }}</li>
          </ul>
        </div>
      </div>

      <!-- footer -->
      <div class="flex items-center justify-between border-t border-white/10 bg-[#141720] px-6 py-3.5">
        <button
          class="flex items-center gap-1 text-xs text-slate-400 transition-colors hover:text-primary"
          @click="showHelp = !showHelp"
        >
          <span class="material-symbols-outlined text-sm">help_outline</span>连接失败排查指引
        </button>
        <div class="flex items-center gap-2.5">
          <button
            class="rounded-lg border border-white/10 bg-white/5 px-4 py-2 text-xs font-semibold text-slate-300 transition-colors hover:bg-white/10"
            @click="close"
          >
            取消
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
            {{ busy ? '处理中…' : submitLabel }}
          </button>
        </div>
      </div>
    </div>
  </div>
</template>
