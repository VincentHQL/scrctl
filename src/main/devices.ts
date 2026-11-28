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
import { reconnectWifi } from './batch'
import { TaskQueue } from './queue'

/** host or host:port, no spaces / shell metacharacters */
const ADDRESS_RE = /^[\w.\-]+(:\d+)?$/

/** the serial of a device connected with `adb connect`: ip:port */
const WIFI_SERIAL_RE = /^(\d{1,3}(?:\.\d{1,3}){3}):(\d{1,5})$/

/** how often the wireless devices that dropped out are tried again */
const RECONNECT_INTERVAL_MS = 10_000
/** `adb mdns services` is slower, and only needed when the old port no longer answers */
const MDNS_INTERVAL_MS = 30_000
/** a device that just came back may not answer `getprop` yet */
const PROPS_RETRIES = 3
const PROPS_RETRY_DELAY_MS = 3_000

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
  /** wireless devices (ip:port) that were online once: adb does not bring them back by itself */
  private readonly watchedWifi = new Set<string>()
  private readonly reconnectQueue = new TaskQueue(MAX_CONCURRENT_ADB_JOBS)
  private reconnectTimer: NodeJS.Timeout | null = null
  private reconnecting = false
  private lastMdns = 0

  start(): void {
    this.stopTracking = trackDevices((entries) => this.update(entries))
    this.reconnectTimer = setInterval(() => void this.reconnectLost(), RECONNECT_INTERVAL_MS)
    this.reconnectTimer.unref()
  }

  stop(): void {
    this.stopTracking?.()
    this.stopTracking = null
    if (this.reconnectTimer) clearInterval(this.reconnectTimer)
    this.reconnectTimer = null
  }

  /** The user disconnected these devices on purpose: stop bringing them back. */
  unwatchWifi(serials: string[]): void {
    for (const serial of serials) this.watchedWifi.delete(serial)
  }

  /** Follows a different adb server: forgets the devices of the old one and tracks the new one. */
  restart(): void {
    this.stop()
    this.watchedWifi.clear()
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
    const ok = result.code === 0 && /connected/i.test(message) && !/cannot|failed/i.test(message)
    if (ok && WIFI_SERIAL_RE.test(target)) this.watchedWifi.add(target)
    return { ok, message }
  }

  /**
   * adb keeps a wireless device in its list as `offline` (or drops it) after the network went away and does
   * not connect again when the device comes back. Tries the devices that dropped out again, and follows a
   * wireless debugging port that changed (the device announces the new one over mDNS).
   */
  private async reconnectLost(): Promise<void> {
    if (this.reconnecting || !this.listLoaded) return
    const lost = [...this.watchedWifi].filter((serial) => this.devices.get(serial)?.state !== 'online')
    if (!lost.length) return
    this.reconnecting = true
    try {
      const unreachable: string[] = []
      await Promise.all(
        lost.map((serial) =>
          this.reconnectQueue.add(async () => {
            const match = WIFI_SERIAL_RE.exec(serial)
            if (!match || !this.watchedWifi.has(serial)) return
            const probe = await this.probe(match[1], Number(match[2]))
            if (!this.watchedWifi.has(serial)) return
            if (probe.ok) await reconnectWifi(serial)
            else unreachable.push(serial)
          })
        )
      )

      if (!unreachable.length || Date.now() - this.lastMdns < MDNS_INTERVAL_MS) return
      this.lastMdns = Date.now()
      const services = (await this.discover()).filter((service) => service.kind === 'connect')
      for (const serial of unreachable) {
        const host = WIFI_SERIAL_RE.exec(serial)?.[1]
        const found = services.find((s) => s.address.startsWith(`${host}:`) && s.address !== serial)
        if (!found || !this.watchedWifi.has(serial)) continue
        if ((await this.connectWifi(found.address)).ok) this.watchedWifi.delete(serial)
      }
    } finally {
      this.reconnecting = false
    }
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
      if (entry.state === 'device' && WIFI_SERIAL_RE.test(entry.serial)) this.watchedWifi.add(entry.serial)
    }
    this.devices = next
    this.scheduleEmit()
    if (!this.listLoaded) {
      // the first list from adb: until now the device list is empty for everyone, not offline
      this.listLoaded = true
      this.emit('loaded')
    }
  }

  private loadProps(serial: string, attempt = 0): void {
    if (this.loadingProps.has(serial)) return
    this.loadingProps.add(serial)
    void this.propQueue
      .add(async (): Promise<boolean> => {
        const result = await runAdbShell(
          serial,
          'getprop ro.product.manufacturer; getprop ro.product.model; getprop ro.build.version.release; getprop ro.build.version.sdk',
          10_000
        )
        if (result.code !== 0) return false
        const [manufacturer = '', model = '', androidVersion = '', sdk = '0'] = result.stdout
          .split('\n')
          .map((s) => s.trim())
        if (!model) return false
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
        return true
      })
      .catch(() => false)
      .then((loaded) => {
        this.loadingProps.delete(serial)
        if (loaded || attempt >= PROPS_RETRIES) return
        // the device is listed but does not answer yet (it just reconnected): look again shortly
        setTimeout(() => {
          if (this.devices.get(serial)?.state === 'online' && !this.props.has(serial)) {
            this.loadProps(serial, attempt + 1)
          }
        }, PROPS_RETRY_DELAY_MS).unref()
      })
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
