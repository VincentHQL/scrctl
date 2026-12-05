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
  /** NTP-style clock offset: deviceTimeUs ≈ clientTimeUs + offsetUs (wall µs). */
  | { type: 'clock'; serial: string; profile: StreamProfile; offsetUs: number }

export type ControlEvent =
  | { type: 'touch'; action: 'down' | 'move' | 'up'; x: number; y: number; pointerId?: number }
  | {
      type: 'key'
      key:
        | 'home'
        | 'back'
        | 'appSwitch'
        | 'power'
        | 'volumeUp'
        | 'volumeDown'
        | 'menu'
        | 'enter'
        | 'backspace'
        | 'delete'
        | 'tab'
        | 'dpadUp'
        | 'dpadDown'
        | 'dpadLeft'
        | 'dpadRight'
    }
  | { type: 'text'; text: string }
  | { type: 'swipe'; x1: number; y1: number; x2: number; y2: number; durationMs?: number }
  /** starts an app on the device by package name */
  | { type: 'startApp'; name: string }

/** An app of a device that has a launcher entry. */
export interface DeviceApp {
  packageName: string
  label: string
  system: boolean
}

/** Which page of the apps of a device to fetch; the search and the system filter are applied on the device. */
export interface AppPageRequest {
  offset: number
  limit: number
  query: string
  includeSystem: boolean
  /** list the apps of the device again (the first page of a new search or list); otherwise the device reuses its last list */
  refresh: boolean
}

export interface AppListPage {
  /** number of apps matching the request, over all pages */
  total: number
  offset: number
  apps: DeviceApp[]
}

/** The icon of an app arrives after its page: `icon` is a `data:image/png;base64,...` URL, empty when it cannot be drawn. */
export interface AppIconEvent {
  serial: string
  packageName: string
  icon: string
}

/** Largest page and longest search text a window may ask for. */
export const MAX_APP_PAGE = 50
export const MAX_APP_QUERY = 100

export type BatchAction = 'reboot' | 'shutdown' | 'install' | 'uninstall' | 'clean' | 'upload' | 'reconnect' | 'disconnect'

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
  /** `description` of the project's `project.json` */
  description?: string
  /** `entry` of the project's `project.json`, relative to the project */
  entry?: string
}

/** Outcome of importing a folder or files into the script library. */
export interface ScriptImportResult {
  /** the project that received the files */
  name: string
  imported: number
  /** entries left behind: unsupported types, oversized files, symlinks, too deep */
  skipped: number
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
  host: string
  port: number
  /** the adb server is on another machine */
  remote: boolean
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

/* ---- task scheduling ---- */

/** Max number of task runs executing at the same time; the rest wait as "pending". */
export const MAX_CONCURRENT_TASK_RUNS = 8
/** The range the setting accepts; the default is MAX_CONCURRENT_TASK_RUNS. */
export const TASK_CONCURRENCY_RANGE = { min: 1, max: 16 } as const

/** Task engine settings kept by the main process. */
export interface TaskConfig {
  /** how many device runs go at the same time, see TASK_CONCURRENCY_RANGE */
  maxConcurrent: number
}

export type TaskConfigError = 'invalidConcurrency'
export type TaskConfigResult = { ok: true; config: TaskConfig } | { ok: false; error: TaskConfigError }

export type TaskScheduleKind = 'manual' | 'once' | 'interval' | 'daily'

export interface TaskSchedule {
  kind: TaskScheduleKind
  /** ignored for `manual` */
  enabled: boolean
  /** once: local date time `YYYY-MM-DDTHH:mm` */
  at?: string
  /** interval: minutes between runs */
  everyMinutes?: number
  /** daily: local time `HH:mm` */
  time?: string
}

export type TaskTarget = { kind: 'group'; groupId: string } | { kind: 'devices'; serials: string[] }

/**
 * Per-device overrides of the task arguments, keyed by device serial. A device's entries are merged
 * over the task `args` at the top level, only for that device.
 */
export type TaskDeviceArgs = Record<string, Record<string, unknown>>

/** A script project of the library, run on devices manually or on a schedule. */
export interface TaskDef {
  id: string
  name: string
  /** script library project */
  project: string
  /** entry script inside the project, e.g. `src/main_flow.js` */
  entry: string
  /** JSON object text, handed to the script as its arguments */
  args: string
  /** overrides of `args` for single devices, see TaskDeviceArgs */
  deviceArgs: TaskDeviceArgs
  target: TaskTarget
  schedule: TaskSchedule
  /** per device, 0 = no limit */
  timeoutSeconds: number
  /** extra attempts after a failed run, 0..3 */
  retries: number
  /**
   * After a device succeeds this task, start that task on the same device.
   * Empty string = no chain.
   */
  nextTaskId: string
  createdAt: string
  /** when the scheduler last started the task (ISO) */
  lastScheduled?: string
}

/** What the editor submits; the id is absent for a new task. */
export type TaskInput = Omit<TaskDef, 'id' | 'createdAt' | 'lastScheduled' | 'deviceArgs' | 'nextTaskId'> & {
  id?: string
  /** absent means no overrides */
  deviceArgs?: TaskDeviceArgs
  /** absent or empty means no chain */
  nextTaskId?: string
}

export type TaskRunState = 'pending' | 'preparing' | 'running' | 'succeeded' | 'failed' | 'stopped'
export type TaskTrigger = 'manual' | 'schedule' | 'retry' | 'chain'

/** Max hops for per-device task chaining; stops runaway loops if config forms a cycle at runtime. */
export const MAX_TASK_CHAIN_DEPTH = 16

export function isTaskRunActive(state: TaskRunState): boolean {
  return state === 'pending' || state === 'preparing' || state === 'running'
}

/** The latest run of a task on a device. */
export interface TaskRunView {
  taskId: string
  serial: string
  batchId: string
  trigger: TaskTrigger
  state: TaskRunState
  /** 0..100 */
  progress: number
  /** 1 for the first try */
  attempt: number
  /** set when the run leaves the queue (ISO) */
  startedAt: string | null
  finishedAt: string | null
  result: string
}

/** One start of a task on a set of devices, kept after it finished. */
export interface TaskHistoryEntry {
  id: string
  taskId: string
  trigger: TaskTrigger
  startedAt: string
  finishedAt: string
  total: number
  succeeded: number
  failed: number
  stopped: number
  /** why nothing ran, for scheduled starts that were skipped */
  note?: string
}

export type TaskLogLevel = 'sys' | 'i' | 'w' | 'e'

export interface TaskLogLine {
  /** ISO */
  time: string
  level: TaskLogLevel
  text: string
}

export interface TaskLogEvent {
  taskId: string
  serial: string
  line: TaskLogLine
}

export interface TaskGroupInfo {
  name: string
  serials: string[]
}

export interface TaskRunnerInfo {
  /** false: starting a task is refused with `message` */
  available: boolean
  /** demo runner: runs are simulated */
  simulated: boolean
  message: string
}

/** A task as the windows see it: the definition plus when the scheduler starts it next. */
export type TaskView = TaskDef & { nextRunAt: string | null }

export interface TaskSnapshot {
  tasks: TaskView[]
  runs: TaskRunView[]
  history: TaskHistoryEntry[]
  /** device groups as last reported by a window, the scheduler resolves group targets with it */
  groups: Record<string, TaskGroupInfo>
  runner: TaskRunnerInfo
  maxConcurrent: number
}

export interface TaskStartResult {
  started: string[]
  skipped: { serial: string; reason: string }[]
}
