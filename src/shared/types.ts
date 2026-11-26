/** Types and constants shared by the main, preload and renderer processes. */

export type DeviceState = 'online' | 'offline' | 'abnormal'
export type ConnectionType = 'usb' | 'wifi'

/** A device as reported by adb (live view). */
export interface DeviceInfo {
  serial: string
  state: DeviceState
  /** raw adb state: device / offline / unauthorized ... */
  rawState: string
  model: string
  manufacturer: string
  androidVersion: string
  sdk: number
  connection: ConnectionType
}

export type StreamProfile = 'wall' | 'full'

export interface ProfileParams {
  maxSize: number
  bitRate: number
  maxFps: number
}

/**
 * Stream specs, mirroring QtScrcpy: the wall keeps every stream small so that many devices
 * can be decoded at once (640 / 1Mbps / 15fps), the pop-out window uses a regular stream.
 */
export const PROFILES: Record<StreamProfile, ProfileParams> = {
  wall: { maxSize: 640, bitRate: 1_000_000, maxFps: 15 },
  full: { maxSize: 1280, bitRate: 8_000_000, maxFps: 60 }
}

/** Max number of streams being started / adb jobs running at the same time (kMaxConcurrent* in QtScrcpy). */
export const MAX_CONCURRENT_STARTS = 8
export const MAX_CONCURRENT_ADB_JOBS = 8

export type PacketKind = 'config' | 'key' | 'delta'

export interface StreamPacket {
  serial: string
  profile: StreamProfile
  kind: PacketKind
  /** presentation timestamp in microseconds */
  pts: number
  data: Uint8Array
}

export type StreamEvent =
  | { type: 'started'; serial: string; profile: StreamProfile; name: string }
  | { type: 'session'; serial: string; profile: StreamProfile; width: number; height: number }
  | { type: 'stopped'; serial: string; profile: StreamProfile; reason?: string }
  | { type: 'error'; serial: string; profile: StreamProfile; message: string }

export type ControlEvent =
  | { type: 'touch'; action: 'down' | 'move' | 'up'; x: number; y: number }
  | { type: 'key'; key: 'home' | 'back' | 'appSwitch' | 'power' | 'volumeUp' | 'volumeDown' | 'menu' }
  | { type: 'text'; text: string }
  | { type: 'swipe'; x1: number; y1: number; x2: number; y2: number; durationMs?: number }

export type BatchAction = 'reboot' | 'shutdown' | 'install' | 'uninstall' | 'clean' | 'upload' | 'reconnect'

export interface BatchRequest {
  serials: string[]
  action: BatchAction
  /** apk path (install), package name (uninstall), local file (upload) */
  arg?: string
}

export interface BatchResult {
  action: BatchAction
  total: number
  succeeded: string[]
  failed: { serial: string; message: string }[]
}

export interface BatchProgress {
  action: BatchAction
  total: number
  done: number
  failed: number
}

export interface SystemStats {
  /** 0..100 */
  cpu: number
  memUsed: number
  memTotal: number
  /** bytes/s, device -> host (video streams) */
  netDown: number
  /** bytes/s, host -> device (control, file transfers) */
  netUp: number
}

export type AppPage = 'tasks' | 'scripts'

/** A script project directory under the scripts library root. */
export interface ScriptProject {
  name: string
}

export type ScriptNodeKind = 'file' | 'folder'

/** A file or folder inside a script project. `path` is relative to the project, using `/`. */
export interface ScriptNode {
  name: string
  path: string
  kind: ScriptNodeKind
  children?: ScriptNode[]
}

export interface AdbStatus {
  running: boolean
  port: number
}

export interface ProbeResult {
  ok: boolean
  /** round trip of the TCP handshake */
  ms: number
  message: string
}

export interface ConnectResult {
  ok: boolean
  message: string
}

/** A device announced through mDNS (Android 11+ wireless debugging). */
export interface DiscoveredService {
  name: string
  kind: 'connect' | 'pairing'
  /** host:port */
  address: string
}
