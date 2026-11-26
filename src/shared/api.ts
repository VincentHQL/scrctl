import type {
  AdbStatus,
  AppPage,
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
  ScriptNode,
  ScriptProject,
  StreamProfile,
  SystemStats
} from './types'

export type Unsubscribe = () => void

/** The narrow API exposed to the renderer through the preload script (window.scrctl). */
export interface ScrctlApi {
  platform: string
  versions: { electron: string; chrome: string; node: string }
  /** true when started with SCRCTL_MOCK=1 */
  mock: boolean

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
    batch(req: BatchRequest): Promise<BatchResult>
    onBatchProgress(cb: (p: BatchProgress) => void): Unsubscribe
  }

  stream: {
    start(serial: string, profile: StreamProfile): Promise<void>
    stop(serial: string, profile: StreamProfile): Promise<void>
    /** hint that the tile is (not) inside the viewport; hidden streams are not forwarded */
    setVisible(serial: string, profile: StreamProfile, visible: boolean): Promise<void>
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
    list(): Promise<ScriptProject[]>
    tree(project: string): Promise<ScriptNode[]>
    read(project: string, file: string): Promise<string>
    write(project: string, file: string, content: string): Promise<void>
    createFile(project: string, file: string): Promise<void>
    createFolder(project: string, folder: string): Promise<void>
    createProject(name: string): Promise<void>
    rename(project: string, from: string, to: string): Promise<void>
    remove(project: string, target: string): Promise<void>
    deleteProject(name: string): Promise<void>
  }

  windows: {
    openPopout(serial: string): Promise<void>
    openPage(page: AppPage): Promise<void>
    /** Keeps the calling window at width:(height - extraHeight) = ratio while it is resized by hand */
    setAspectRatio(ratio: number, extraHeight: number): Promise<void>
  }

  dialogs: {
    pickFile(options: { title?: string; filters?: { name: string; extensions: string[] }[] }): Promise<string | null>
  }
}
