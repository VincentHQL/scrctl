import { app, BrowserWindow, dialog, shell } from 'electron'
import { autoUpdater, type UpdateInfo } from 'electron-updater'
import { tr } from '../shared/i18n.ts'
import { IPC } from '../shared/ipc'
import { emptyUpdateStatus, type UpdateStatus } from '../shared/update'

const RELEASES_URL = 'https://github.com/VincentHQL/scrctl/releases'
/** Wait after ready so startup work settles before the network check. */
const STARTUP_CHECK_DELAY_MS = 5_000

type Broadcast = (channel: string, payload: unknown) => void

let status: UpdateStatus = emptyUpdateStatus('0.0.0', false)
let broadcast: Broadcast = () => undefined
let checking = false
let promptOpen = false
let wired = false

function canInstallInApp(): boolean {
  return app.isPackaged && process.platform !== 'darwin'
}

function releaseUrlFor(info?: UpdateInfo | null): string {
  const tag = info?.version ? `v${info.version}` : ''
  return tag ? `${RELEASES_URL}/tag/${tag}` : RELEASES_URL
}

function setStatus(patch: Partial<UpdateStatus>): UpdateStatus {
  status = { ...status, ...patch }
  broadcast(IPC.updateChanged, status)
  return status
}

function ensureWired(): void {
  if (wired) return
  wired = true

  autoUpdater.autoDownload = false
  autoUpdater.autoInstallOnAppQuit = true
  autoUpdater.allowPrerelease = false

  autoUpdater.on('checking-for-update', () => {
    setStatus({ state: 'checking', message: undefined, percent: undefined })
  })

  autoUpdater.on('update-available', (info) => {
    setStatus({
      state: 'available',
      version: info.version,
      releaseUrl: releaseUrlFor(info),
      message: undefined,
      percent: undefined
    })
  })

  autoUpdater.on('update-not-available', () => {
    setStatus({
      state: 'upToDate',
      version: undefined,
      releaseUrl: undefined,
      message: undefined,
      percent: undefined
    })
  })

  autoUpdater.on('download-progress', (progress) => {
    setStatus({
      state: 'downloading',
      percent: Math.max(0, Math.min(100, Math.round(progress.percent))),
      message: undefined
    })
  })

  autoUpdater.on('update-downloaded', (info) => {
    setStatus({
      state: 'downloaded',
      version: info.version,
      releaseUrl: releaseUrlFor(info),
      percent: 100,
      message: undefined
    })
  })

  autoUpdater.on('error', (error) => {
    const message = error?.message || String(error)
    console.error('[update]', message)
    setStatus({ state: 'error', message, percent: undefined })
  })
}

export function getUpdateStatus(): UpdateStatus {
  return status
}

export function openDownloadPage(): boolean {
  const url = status.releaseUrl || RELEASES_URL
  void shell.openExternal(url)
  return true
}

/**
 * Downloads the update and quits to install. Only for packaged win/linux builds.
 * On macOS (unsigned) this opens the release page instead.
 */
export async function downloadAndInstall(): Promise<UpdateStatus> {
  if (!app.isPackaged) {
    return setStatus({ state: 'unsupported', message: tr('settings.updateDevOnly') })
  }
  if (!canInstallInApp()) {
    openDownloadPage()
    return status
  }
  if (status.state === 'downloaded') {
    autoUpdater.quitAndInstall(false, true)
    return status
  }
  ensureWired()
  setStatus({ state: 'downloading', percent: 0, message: undefined })
  try {
    await autoUpdater.downloadUpdate()
    // downloadUpdate resolves when the file is ready; the event handler also sets state
    setStatus({ state: 'downloaded', percent: 100 })
    autoUpdater.quitAndInstall(false, true)
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    console.error('[update] download failed', message)
    setStatus({ state: 'error', message })
  }
  return status
}

async function promptForUpdate(info: UpdateInfo): Promise<void> {
  if (promptOpen) return
  const win = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]
  if (!win || win.isDestroyed()) return

  promptOpen = true
  try {
    const install = canInstallInApp()
    const buttons = install
      ? [tr('settings.updateDownloadInstall'), tr('settings.updateLater')]
      : [tr('settings.updateOpenDownload'), tr('settings.updateLater')]
    const { response } = await dialog.showMessageBox(win, {
      type: 'info',
      buttons,
      defaultId: 0,
      cancelId: 1,
      title: tr('settings.updateAvailableTitle'),
      message: tr('settings.updateAvailableMessage', {
        version: info.version,
        current: app.getVersion()
      })
    })
    if (response !== 0) return
    if (install) await downloadAndInstall()
    else openDownloadPage()
  } finally {
    promptOpen = false
  }
}

/**
 * Checks GitHub Releases for a newer version.
 * When `silent` is true, only prompts if an update exists (startup path).
 */
export async function checkForAppUpdates(options: { silent?: boolean } = {}): Promise<UpdateStatus> {
  const silent = Boolean(options.silent)

  if (!app.isPackaged) {
    return setStatus({
      ...emptyUpdateStatus(app.getVersion(), false),
      state: 'unsupported',
      message: tr('settings.updateDevOnly')
    })
  }

  if (status.state === 'downloading' || status.state === 'downloaded') return status
  if (checking) return status

  checking = true
  ensureWired()
  setStatus({
    currentVersion: app.getVersion(),
    canInstall: canInstallInApp(),
    state: 'checking',
    message: undefined,
    percent: undefined
  })

  try {
    const result = await autoUpdater.checkForUpdates()
    const info = result?.updateInfo
    if (status.state === 'available' && info) {
      if (silent) void promptForUpdate(info)
      return status
    }
    if (status.state === 'checking' || status.state === 'idle') {
      setStatus({ state: 'upToDate', version: undefined, releaseUrl: undefined })
    }
    return status
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    console.error('[update] check failed', message)
    // keep quiet on startup network failures
    if (silent) setStatus({ state: 'idle', message: undefined })
    else setStatus({ state: 'error', message })
    return status
  } finally {
    checking = false
  }
}

/** Hook updater into the app: IPC helpers are registered by the caller. */
export function initUpdater(send: Broadcast): void {
  broadcast = send
  status = emptyUpdateStatus(app.getVersion(), canInstallInApp())
  if (!app.isPackaged) return
  ensureWired()
  setTimeout(() => {
    void checkForAppUpdates({ silent: true })
  }, STARTUP_CHECK_DELAY_MS).unref()
}
