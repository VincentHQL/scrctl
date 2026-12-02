/** App update status shared by main, preload and the settings UI. */

export type UpdateState =
  | 'idle'
  | 'checking'
  | 'available'
  | 'downloading'
  | 'downloaded'
  | 'upToDate'
  | 'error'
  | 'unsupported'

export interface UpdateStatus {
  /** `app.getVersion()` */
  currentVersion: string
  state: UpdateState
  /** Remote version when known */
  version?: string
  /** 0–100 while downloading */
  percent?: number
  /** Human-readable error or note */
  message?: string
  /** Release notes page or installer URL when available */
  releaseUrl?: string
  /**
   * Whether this build can download and install in-app.
   * false on macOS (unsigned) and when not packaged.
   */
  canInstall: boolean
}

export function emptyUpdateStatus(currentVersion: string, canInstall: boolean): UpdateStatus {
  return {
    currentVersion,
    state: 'idle',
    canInstall
  }
}
