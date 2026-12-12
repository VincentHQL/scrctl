import type { VideoCodec } from '@shared/encoders'
import { isLanguagePreference, type LanguagePreference } from '@shared/i18n'
import { DEFAULT_STREAM_SETTINGS, normalizeStreamSettings } from '@shared/stream'
import { defineStore } from 'pinia'
import { ref } from 'vue'
import { loadJson, saveJson } from '@/stores/storage'

export type ThemeMode = 'dark' | 'light' | 'system'
export type UiFont = 'default' | 'system'
export type EditorFont = 'mono' | 'system'

export interface AppSettings {
  /** drop the frame rate of tiles that are not in the foreground */
  autoThrottle: boolean
  /** video codec sent to the device; only codecs the client decodes are offered */
  videoCodec: VideoCodec
  /** max frame rate of a stream */
  maxFps: number
  /** per device bit rate limit, in Mbps */
  bitrateMbps: number
  /** longest side of the pop-out picture in px, 0 = original resolution */
  maxSize: number
  /** capture orientation of the device, -1 = follow the device */
  lockOrientation: number
  /** keep the device awake while it is streamed */
  stayAwake: boolean
  /** turn the device screen off while it is streamed */
  screenOff: boolean
  /** decode the pop-out picture with the GPU */
  hardwareDecode: boolean
  /** frame rate overlay in the pop-out window */
  showFps: boolean
  /** interface language of every window, `system` follows the language of the system */
  language: LanguagePreference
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
  ...DEFAULT_STREAM_SETTINGS,
  hardwareDecode: true,
  showFps: false,
  language: 'system',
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
  const stored = { ...DEFAULT_SETTINGS, ...loadJson<Partial<AppSettings>>(KEY, {}) }
  if (!isLanguagePreference(stored.language)) stored.language = DEFAULT_SETTINGS.language
  // keep only valid stream values; this also drops the encoder name older versions stored
  delete (stored as Partial<Record<'videoEncoder', unknown>>).videoEncoder
  return { ...stored, ...normalizeStreamSettings(stored) }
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
