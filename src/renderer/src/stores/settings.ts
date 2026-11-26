import { defineStore } from 'pinia'
import { ref } from 'vue'
import { loadJson, saveJson } from './storage'

export type Encoder = 'h264' | 'h265' | 'av1'
export type ThemeMode = 'dark' | 'light' | 'system'
export type UiFont = 'default' | 'system'
export type EditorFont = 'mono' | 'system'

export interface AppSettings {
  /** drop the frame rate of tiles that are not in the foreground */
  autoThrottle: boolean
  encoder: Encoder
  /** max frame rate of a stream */
  maxFps: number
  /** per device bit rate limit, in Mbps */
  bitrateMbps: number
  /** color scheme of every window */
  theme: ThemeMode
  /** page zoom factor of every window, 1 = 100% */
  uiZoom: number
  /** font family of the interface */
  uiFont: UiFont
  /** font family of the script editor and console */
  editorFont: EditorFont
  /** font size of the script editor, in px */
  editorFontSize: number
}

export const DEFAULT_SETTINGS: AppSettings = {
  autoThrottle: true,
  encoder: 'h264',
  maxFps: 45,
  bitrateMbps: 4,
  theme: 'dark',
  uiZoom: 1,
  uiFont: 'default',
  editorFont: 'mono',
  editorFontSize: 12
}

export const UI_ZOOM_OPTIONS = [0.8, 0.9, 1, 1.1, 1.25, 1.5]
export const EDITOR_FONT_SIZE_RANGE = { min: 10, max: 20 }

const KEY = 'scrctl.settings'

function readSettings(): AppSettings {
  return { ...DEFAULT_SETTINGS, ...loadJson<Partial<AppSettings>>(KEY, {}) }
}

export const useSettingsStore = defineStore('settings', () => {
  const settings = ref<AppSettings>(readSettings())

  function save(next: AppSettings): void {
    settings.value = { ...next }
    saveJson(KEY, settings.value)
  }

  // the other windows (main, popout, script studio) share this storage: follow their saves
  window.addEventListener('storage', (event) => {
    if (event.key === KEY) settings.value = readSettings()
  })

  return { settings, save }
})
