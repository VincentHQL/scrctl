import { app, Menu, Tray, nativeImage } from 'electron'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { onMainLocaleChange } from './i18n'
import { tr } from '../shared/i18n.ts'
import {
  DEFAULT_TRAY_PREFS,
  parseTrayPrefs,
  type CloseAction,
  type TrayPrefs
} from '../shared/tray.ts'

export type { CloseAction, TrayPrefs }

let prefs: TrayPrefs = { ...DEFAULT_TRAY_PREFS }
let prefsFile: string | null = null
let tray: Tray | null = null
let unsubLocale: (() => void) | null = null

/** Loads the saved close-window preference; a missing or damaged file means defaults. */
export function initTrayPrefs(file: string | null): void {
  prefsFile = file
  if (!file) return
  try {
    prefs = parseTrayPrefs(JSON.parse(readFileSync(file, 'utf8')))
  } catch {
    // first run, or a damaged file
  }
}

export function getTrayPrefs(): TrayPrefs {
  return { ...prefs }
}

/** Validates, keeps and saves the preference. Invalid values are ignored. */
export function setTrayPrefs(raw: unknown): TrayPrefs {
  const next = parseTrayPrefs(raw)
  prefs = next
  if (prefsFile) {
    try {
      mkdirSync(dirname(prefsFile), { recursive: true })
      writeFileSync(prefsFile, JSON.stringify(prefs, null, 2))
    } catch {
      // not remembered: the preference still applies until the app quits
    }
  }
  return { ...prefs }
}

export function getCloseAction(): CloseAction {
  return prefs.closeAction
}

export function setCloseAction(action: CloseAction): void {
  setTrayPrefs({ closeAction: action })
}

export type TrayHandlers = {
  showMain: () => void
  openSettings: () => void
  quit: () => void
}

function trayIcon(): Electron.NativeImage {
  // same path as the Dock icon in index.ts; packaged builds ship build/icon.png via electron-builder files
  const image = nativeImage.createFromPath(join(app.getAppPath(), 'build', 'icon.png'))
  if (!image.isEmpty()) return image.resize({ width: 16, height: 16 })
  return nativeImage.createEmpty()
}

function buildMenu(handlers: TrayHandlers): Menu {
  return Menu.buildFromTemplate([
    { label: tr('tray.show'), click: () => handlers.showMain() },
    { label: tr('tray.settings'), click: () => handlers.openSettings() },
    { type: 'separator' },
    { label: tr('tray.quit'), click: () => handlers.quit() }
  ])
}

/** Creates the tray icon and keeps its menu language in sync with the main process locale. */
export function initTray(handlers: TrayHandlers): void {
  destroyTray()
  const icon = trayIcon()
  tray = new Tray(icon.isEmpty() ? nativeImage.createEmpty() : icon)
  tray.setToolTip('scrctl')
  const applyMenu = (): void => {
    if (tray && !tray.isDestroyed()) tray.setContextMenu(buildMenu(handlers))
  }
  applyMenu()
  tray.on('click', () => handlers.showMain())
  unsubLocale = onMainLocaleChange(() => applyMenu())
}

export function destroyTray(): void {
  unsubLocale?.()
  unsubLocale = null
  if (tray) {
    tray.destroy()
    tray = null
  }
}

export function hasTray(): boolean {
  return tray !== null && !tray.isDestroyed()
}
