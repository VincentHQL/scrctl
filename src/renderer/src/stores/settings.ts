import { defineStore } from 'pinia'
import { ref } from 'vue'
import { loadJson, saveJson } from './storage'

export type Encoder = 'h264' | 'h265' | 'av1'

export interface AppSettings {
  /** drop the frame rate of tiles that are not in the foreground */
  autoThrottle: boolean
  encoder: Encoder
  /** max frame rate of a stream */
  maxFps: number
  /** per device bit rate limit, in Mbps */
  bitrateMbps: number
}

export const DEFAULT_SETTINGS: AppSettings = {
  autoThrottle: true,
  encoder: 'h264',
  maxFps: 45,
  bitrateMbps: 4
}

const KEY = 'scrctl.settings'

export const useSettingsStore = defineStore('settings', () => {
  const settings = ref<AppSettings>({ ...DEFAULT_SETTINGS, ...loadJson<Partial<AppSettings>>(KEY, {}) })

  function save(next: AppSettings): void {
    settings.value = { ...next }
    saveJson(KEY, settings.value)
  }

  return { settings, save }
})
