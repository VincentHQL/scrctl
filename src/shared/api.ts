import type { AdbConfig, AdbConfigResult, AdbInfo, AdbTestOutcome } from './adb'
import type { TrayPrefs } from './tray'
import type { ArgsSpec } from './argsForm'
import type { AiChatRequest, AiChatResult, AiConfigInput, AiConfigView, AiStreamEvent, AiTestResult } from './ai'
import type { Locale } from './i18n'
import type { UpdateStatus } from './update'
import type { EncoderReport } from './encoders'
import type { StreamOptions } from './stream'
import type {
  AdbStatus,
  AppIconEvent,
  AppPage,
  AppListPage,
  AppPageRequest,
  BatchProgress,
  BatchRequest,
  BatchResult,
  ConnectResult,
  ControlEvent,
  DeviceInfo,
  DiscoveredService,
  ProbeResult,
  StreamEvent,
  StreamPacket,
  ScriptImportResult,
  ScriptNode,
  ScriptProject,
  StreamProfile,
  SystemStats,
  TaskConfig,
  TaskConfigResult,
  TaskDef,
  TaskGroupInfo,
  TaskInput,
  TaskLogEvent,
  TaskLogLevel,
  TaskLogLine,
  TaskSnapshot,
  TaskStartResult
} from './types'

export type Unsubscribe = () => void

/** The narrow API exposed to the renderer through the preload script (window.scrctl). */
export interface ScrctlApi {
  platform: string
  versions: { electron: string; chrome: string; node: string }
  /** true when started with SCRCTL_MOCK=1 */
  mock: boolean

  app: {
    getVersion(): Promise<string>
  }

  update: {
    getStatus(): Promise<UpdateStatus>
    /** When `silent` is true, only prompts if an update exists (startup path). */
    check(silent?: boolean): Promise<UpdateStatus>
    /** Win/Linux: download and install. macOS: opens the release page. */
    download(): Promise<UpdateStatus>
    openDownload(): Promise<boolean>
    onChange(cb: (status: UpdateStatus) => void): Unsubscribe
  }

  devices: {
    list(): Promise<DeviceInfo[]>
    onChange(cb: (devices: DeviceInfo[]) => void): Unsubscribe
    connectWifi(address: string): Promise<ConnectResult>
    /** Android 11+ wireless debugging: `adb pair host:port code` */
    pair(address: string, code: string): Promise<ConnectResult>
    /** TCP handshake against host:port, used to check reachability before connecting */
    probe(host: string, port: number): Promise<ProbeResult>
    /** Devices announcing wireless debugging on the local network (mDNS) */
    discover(): Promise<DiscoveredService[]>
    adbStatus(): Promise<AdbStatus>
    /**
     * Video encoders of the online devices (only `serials` when given), queried like
     * `scrcpy --list-encoders`.
     */
    listEncoders(serials?: string[], force?: boolean): Promise<EncoderReport[]>
    /**
     * One page of the apps of the device, over its control channel (the pop-out window of the device
     * must be streaming). Their icons follow through `onAppIcon`. Rejects when a newer request replaced
     * this one, when the device does not answer, or when there is no stream.
     */
    listApps(serial: string, request: AppPageRequest): Promise<AppListPage>
    onAppIcon(cb: (e: AppIconEvent) => void): Unsubscribe
    batch(req: BatchRequest): Promise<BatchResult>
    onBatchProgress(cb: (p: BatchProgress) => void): Unsubscribe
    /** PNG bytes from `adb exec-out screencap -p` on an online device. */
    screenshot(serial: string): Promise<ArrayBuffer>
  }

  stream: {
    /** `options` come from the stream settings, see resolveStreamOptions */
    start(serial: string, profile: StreamProfile, options?: StreamOptions): Promise<void>
    stop(serial: string, profile: StreamProfile): Promise<void>
    /** hint that the tile is (not) inside the viewport; hidden streams are not forwarded */
    setVisible(serial: string, profile: StreamProfile, visible: boolean): Promise<void>
    /** the decoder lost the picture (dropped frames, decode error): asks the device for a key frame right away */
    requestKeyFrame(serial: string, profile: StreamProfile): Promise<void>
    onPacket(cb: (p: StreamPacket) => void): Unsubscribe
    onEvent(cb: (e: StreamEvent) => void): Unsubscribe
  }

  control: {
    /**
     * Sends an input event to the given streams. With `mirror`, and group sync enabled, the same
     * event is also replayed on every device of the sync group (like QtScrcpy's GroupController).
     */
    send(
      targets: { serial: string; profile: StreamProfile }[],
      event: ControlEvent,
      mirror?: boolean
    ): Promise<number>
    /** Devices that follow the input of the one being operated while sync is on. */
    setGroupSync(enabled: boolean, serials: string[]): Promise<void>
  }

  system: {
    onStats(cb: (s: SystemStats) => void): Unsubscribe
  }

  scripts: {
    /** The workspace folder that holds the projects; null until the user has chosen one. */
    workspace(): Promise<string | null>
    /** Asks for a folder; null when the dialog is cancelled. Nothing changes until `setWorkspace`. */
    pickWorkspace(): Promise<string | null>
    /** Makes a folder returned by `pickWorkspace` the workspace; rejects with a readable message when unusable. */
    setWorkspace(path: string): Promise<void>
    /** Fires in every window when the workspace changes. */
    onWorkspaceChange(cb: (path: string | null) => void): Unsubscribe
    /** The projects of the workspace: first-level folders with a `project.json`. Rejects while there is no workspace. */
    list(): Promise<ScriptProject[]>
    tree(project: string): Promise<ScriptNode[]>
    /** The `args` defaults and `argsSchema` of the project's `project.json`; empty when there is none or it is unreadable. */
    argsSpec(project: string): Promise<ArgsSpec>
    read(project: string, file: string): Promise<string>
    /** Image file as a `data:` URL for the studio preview. */
    readImage(project: string, file: string): Promise<string>
    write(project: string, file: string, content: string): Promise<void>
    createFile(project: string, file: string): Promise<void>
    createFolder(project: string, folder: string): Promise<void>
    createProject(name: string): Promise<void>
    rename(project: string, from: string, to: string): Promise<void>
    remove(project: string, target: string): Promise<void>
    deleteProject(name: string): Promise<void>
    renameProject(from: string, to: string): Promise<void>
    /** Copies the project to `<name>-copy` and resolves to the new name. */
    duplicateProject(name: string): Promise<string>
    /** Asks for a folder and imports it as a new project; null when the dialog is cancelled. */
    importProject(): Promise<ScriptImportResult | null>
    /** Asks for script files and copies them into the project; null when the dialog is cancelled. */
    importFiles(project: string): Promise<ScriptImportResult | null>
    /** Asks for a destination folder and writes the project there; resolves to the new path, or null if cancelled. */
    exportProject(name: string): Promise<string | null>
    /** Runs `entry` of `project` on `serial` with the script engine. Logs arrive through `onTestLog`. */
    runTest(request: { project: string; entry: string; serial: string }): Promise<{ ok: boolean; result: string }>
    /** Stops the test run started by `runTest`. */
    stopTest(): Promise<void>
    onTestLog(cb: (event: { level: TaskLogLevel; text: string }) => void): Unsubscribe
  }

  /** The model of the script assistant. The key stays in the main process; requests go out from there. */
  ai: {
    getConfig(): Promise<AiConfigView>
    /** validates and saves; rejects with a readable message */
    setConfig(config: AiConfigInput): Promise<AiConfigView>
    /** tries the given settings (the saved key when `apiKey` is undefined) without saving them */
    test(config: AiConfigInput): Promise<AiTestResult>
    /** One model call: resolves to the whole answer, `onStream` fires with its text while it is written. Rejects when aborted or failed. */
    chat(request: AiChatRequest): Promise<AiChatResult>
    abort(id: string): Promise<void>
    onStream(cb: (event: AiStreamEvent) => void): Unsubscribe
  }

  /** An interactive `adb shell` on a device; a window has one session, opening another closes the first. */
  terminal: {
    /** Resolves to the session id; rejects with a readable message when the device is missing or not online. */
    open(serial: string, cols: number, rows: number): Promise<number>
    write(id: number, data: string): void
    resize(id: number, cols: number, rows: number): void
    close(id: number): void
    onData(cb: (event: { id: number; data: string }) => void): Unsubscribe
    /** The shell ended on its own (device unplugged, `exit` typed ...). */
    onExit(cb: (event: { id: number; code: number | null }) => void): Unsubscribe
  }

  /** The task engine lives in the main process; every window mirrors its snapshot. */
  tasks: {
    snapshot(): Promise<TaskSnapshot>
    /** the task engine settings, as the main process keeps them */
    getConfig(): Promise<TaskConfig>
    /** validates and saves the settings; they apply at once */
    setConfig(config: TaskConfig): Promise<TaskConfigResult>
    onChange(cb: (snapshot: TaskSnapshot) => void): Unsubscribe
    onLog(cb: (event: TaskLogEvent) => void): Unsubscribe
    /** every log line of the task's latest runs, oldest first */
    logs(taskId: string): Promise<{ serial: string; line: TaskLogLine }[]>
    /** creates the task, or updates it when `id` is set; rejects with a readable message when invalid */
    save(input: TaskInput): Promise<TaskDef>
    remove(id: string): Promise<void>
    duplicate(id: string): Promise<TaskDef>
    setScheduleEnabled(id: string, enabled: boolean): Promise<void>
    /** starts on `serials`, or on the task's own targets; rejects when nothing could be started */
    run(id: string, serials?: string[]): Promise<TaskStartResult>
    stop(id: string, serials?: string[]): Promise<void>
    stopAll(): Promise<void>
    retryFailed(id: string): Promise<TaskStartResult>
    clearFinished(id: string): Promise<void>
    /** tells the scheduler which devices are in which group */
    syncGroups(groups: Record<string, TaskGroupInfo>): Promise<void>
    /** a device came back under another serial: its targets and overrides follow it */
    renameDevice(from: string, to: string): Promise<void>
    /** a remembered device was deleted: strip it from targets and per-device overrides */
    removeDevice(serial: string): Promise<void>
    /** asks where to save, resolves to the path or null when cancelled */
    exportLog(id: string, serial?: string): Promise<string | null>
  }

  windows: {
    openPopout(serial: string): Promise<void>
    openPage(page: AppPage): Promise<void>
    /** Brings the main window forward with its settings open, on `tab` when given (e.g. `model`). */
    openSettings(tab?: string): Promise<void>
    /** Fires in the window that owns the settings when another window asks for them. */
    onOpenSettings(cb: (tab: string | null) => void): Unsubscribe
    /** Keeps the calling window at width:(height - extraHeight) = ratio while it is resized by hand */
    setAspectRatio(ratio: number, extraHeight: number): Promise<void>
  }

  dialogs: {
    pickFile(options: { title?: string; filters?: { name: string; extensions: string[] }[] }): Promise<string | null>
  }

  adb: {
    /** the saved adb settings and what they resolve to (executable, server) */
    get(): Promise<{ config: AdbConfig; info: AdbInfo }>
    /** saves and applies the settings: the main process reconnects to the (new) adb server and the running streams restart */
    set(config: AdbConfig): Promise<AdbConfigResult>
    /** checks an adb server and executable without saving anything */
    test(config: AdbConfig): Promise<AdbTestOutcome>
    /** `adb kill-server` + `start-server`; false for a server on another machine */
    restartServer(): Promise<boolean>
  }

  /** Close-to-tray preference lives in the main process so the window close handler can read it. */
  tray: {
    get(): Promise<TrayPrefs>
    set(prefs: TrayPrefs): Promise<TrayPrefs>
  }

  i18n: {
    /** tells the main process which language the windows use, for native dialogs, window titles and task messages */
    setLocale(locale: Locale): Promise<void>
  }

  appearance: {
    /** page zoom of the calling window, 1 = 100% */
    setZoomFactor(factor: number): void
  }

  companion: {
    /** QR invite for a device serial; payload is JSON for the Android companion app */
    createInvite(serial: string): Promise<{
      payload: {
        v: number
        host: string
        port: number
        token: string
        serial: string
        model?: string
        name?: string
      }
      qrDataUrl: string
      expiresAt: number
    }>
    status(): Promise<{
      enabled: boolean
      listening: boolean
      port: number
      host: string | null
      clients: number
      activeSerials: string[]
    }>
    /** Fires when phone companion takes or releases exclusive control of device serials. */
    onRelayChange(cb: (payload: { activeSerials: string[] }) => void): Unsubscribe
    /** Kick the phone companion and revoke its invite so Desktop can control the device again. */
    reclaim(serial: string): Promise<boolean>
    getConfig(): Promise<{ enabled: boolean; port: number; hostOverride: string }>
    setConfig(config: {
      enabled?: boolean
      port?: number
      hostOverride?: string
    }): Promise<{ enabled: boolean; port: number; hostOverride: string }>
  }
}
