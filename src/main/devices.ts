import { EventEmitter } from 'node:events'
import net from 'node:net'
import type {
  AdbStatus,
  ConnectionType,
  ConnectResult,
  DeviceInfo,
  DeviceState,
  DiscoveredService,
  ProbeResult
} from '../shared/types'
import { MAX_CONCURRENT_ADB_JOBS } from '../shared/types'
import { adbServer, adbServerReachable, runAdb, runAdbShell, trackDevices, type AdbListEntry } from './adb'
import { TaskQueue } from './queue'

/** host or host:port, no spaces / shell metacharacters */
const ADDRESS_RE = /^[\w.\-]+(:\d+)?$/

interface DeviceProps {
  manufacturer: string
  model: string
  androidVersion: string
  sdk: number
}

function mapState(raw: string): DeviceState {
  if (raw === 'device') return 'online'
  if (raw === 'offline') return 'offline'
  // unauthorized / no permissions / connecting ...
  return 'abnormal'
}

function connectionOf(serial: string): ConnectionType {
  // wireless adb serials look like 192.168.1.5:5555 or adb-XXXX._adb-tls-connect._tcp
  return serial.includes(':') || serial.includes('_adb-tls') ? 'wifi' : 'usb'
}

/** Tracks the devices known to adb and enriches them with their build properties. */
export class DeviceManager extends EventEmitter {
  private devices = new Map<string, DeviceInfo>()
  private props = new Map<string, DeviceProps>()
  private loadingProps = new Set<string>()
  private readonly propQueue = new TaskQueue(MAX_CONCURRENT_ADB_JOBS)
  private stopTracking: (() => void) | null = null
  private emitTimer: NodeJS.Timeout | null = null
  private listLoaded = false

  start(): void {
    this.stopTracking = trackDevices((entries) => this.update(entries))
  }

  stop(): void {
    this.stopTracking?.()
    this.stopTracking = null
  }

  /** Follows a different adb server: forgets the devices of the old one and tracks the new one. */
  restart(): void {
    this.stop()
    this.props.clear()
    this.devices = new Map()
    this.scheduleEmit()
    this.start()
  }

  list(): DeviceInfo[] {
    return [...this.devices.values()]
  }

  async connectWifi(address: string): Promise<ConnectResult> {
    const target = address.trim()
    if (!ADDRESS_RE.test(target)) {
      return { ok: false, message: 'invalid address' }
    }
    const result = await runAdb(['connect', target], 15_000)
    const message = (result.stdout || result.stderr).trim()
    return { ok: result.code === 0 && /connected/i.test(message) && !/cannot|failed/i.test(message), message }
  }

  /** Android 11+ wireless debugging: pairs with the address/code shown on the device. */
  async pair(address: string, code: string): Promise<ConnectResult> {
    const target = address.trim()
    const secret = code.trim()
    if (!ADDRESS_RE.test(target) || !target.includes(':')) return { ok: false, message: 'invalid address' }
    if (!/^[\w-]{4,32}$/.test(secret)) return { ok: false, message: 'invalid pairing code' }
    const result = await runAdb(['pair', target, secret], 20_000)
    const message = (result.stdout || result.stderr).trim()
    return { ok: result.code === 0 && /successfully paired/i.test(message), message }
  }

  /** Reachability check: a plain TCP handshake against the adb port of the device. */
  probe(host: string, port: number): Promise<ProbeResult> {
    return new Promise((resolve) => {
      if (!/^[\w.\-]+$/.test(host) || !Number.isInteger(port) || port < 1 || port > 65535) {
        resolve({ ok: false, ms: 0, message: 'invalid address' })
        return
      }
      const started = Date.now()
      const socket = net.connect({ host, port })
      const done = (ok: boolean, message: string): void => {
        socket.destroy()
        resolve({ ok, ms: Date.now() - started, message })
      }
      socket.setTimeout(2500)
      socket.once('connect', () => done(true, 'ok'))
      socket.once('timeout', () => done(false, 'timeout'))
      socket.once('error', (e: NodeJS.ErrnoException) => done(false, e.code ?? e.message))
    })
  }

  /** Devices that currently announce wireless debugging (connect) or a pairing session (pair). */
  async discover(): Promise<DiscoveredService[]> {
    const result = await runAdb(['mdns', 'services'], 8_000)
    if (result.code !== 0) return []
    const services: DiscoveredService[] = []
    for (const line of result.stdout.split('\n')) {
      const parts = line.trim().split(/\s+/)
      if (parts.length < 3) continue
      const [name, type, address] = parts
      const kind = type.includes('_adb-tls-pairing') ? 'pairing' : type.includes('_adb-tls-connect') ? 'connect' : null
      if (kind && /^[\w.\-]+:\d+$/.test(address)) services.push({ name, kind, address })
    }
    return services
  }

  async adbStatus(): Promise<AdbStatus> {
    const server = adbServer()
    return { running: await adbServerReachable(), host: server.host, port: server.port, remote: !server.local }
  }

  private update(entries: AdbListEntry[]): void {
    const next = new Map<string, DeviceInfo>()
    for (const entry of entries) {
      const known = this.props.get(entry.serial)
      next.set(entry.serial, {
        serial: entry.serial,
        state: mapState(entry.state),
        rawState: entry.state,
        model: known?.model ?? entry.model ?? entry.serial,
        manufacturer: known?.manufacturer ?? '',
        androidVersion: known?.androidVersion ?? '',
        sdk: known?.sdk ?? 0,
        connection: connectionOf(entry.serial)
      })
      if (entry.state === 'device' && !known) this.loadProps(entry.serial)
    }
    this.devices = next
    this.scheduleEmit()
    if (!this.listLoaded) {
      // the first list from adb: until now the device list is empty for everyone, not offline
      this.listLoaded = true
      this.emit('loaded')
    }
  }

  private loadProps(serial: string): void {
    if (this.loadingProps.has(serial)) return
    this.loadingProps.add(serial)
    void this.propQueue
      .add(async () => {
        const result = await runAdbShell(
          serial,
          'getprop ro.product.manufacturer; getprop ro.product.model; getprop ro.build.version.release; getprop ro.build.version.sdk',
          10_000
        )
        if (result.code !== 0) return
        const [manufacturer = '', model = '', androidVersion = '', sdk = '0'] = result.stdout
          .split('\n')
          .map((s) => s.trim())
        if (!model) return
        this.props.set(serial, { manufacturer, model, androidVersion, sdk: parseInt(sdk, 10) || 0 })
        const current = this.devices.get(serial)
        if (current) {
          this.devices.set(serial, {
            ...current,
            manufacturer,
            model,
            androidVersion,
            sdk: parseInt(sdk, 10) || 0
          })
          this.scheduleEmit()
        }
      })
      .finally(() => this.loadingProps.delete(serial))
  }

  /** Coalesces bursts of changes (many devices plugged in at once) into one notification. */
  private scheduleEmit(): void {
    if (this.emitTimer) return
    this.emitTimer = setTimeout(() => {
      this.emitTimer = null
      this.emit('changed', this.list())
    }, 150)
  }
}
