import { normalizeStreamSettings, pickStreamSettings, type StreamSettings } from '@shared/stream'
import { defineStore } from 'pinia'
import { ref } from 'vue'
import { useSettingsStore } from '@/stores/settings'
import { loadJson, saveJson } from '@/stores/storage'

const KEY = 'scrctl.deviceStream'

type Custom = Record<string, StreamSettings>

function readCustom(): Custom {
  const raw = loadJson<Record<string, unknown>>(KEY, {})
  const custom: Custom = {}
  if (raw && typeof raw === 'object') {
    for (const [serial, value] of Object.entries(raw)) custom[serial] = normalizeStreamSettings(value)
  }
  return custom
}

/**
 * Stream parameters per device. A device without its own parameters uses the defaults of the settings
 * page, so a changed default reaches it too; saving parameters for a device makes it independent.
 */
export const useDeviceStreamStore = defineStore('deviceStream', () => {
  const settings = useSettingsStore()
  const custom = ref<Custom>(readCustom())

  /** The settings page values every device without its own parameters uses. */
  function defaults(): StreamSettings {
    return pickStreamSettings(settings.settings)
  }

  function isCustom(serial: string): boolean {
    return serial in custom.value
  }

  /** The parameters a device streams with right now. */
  function paramsOf(serial: string): StreamSettings {
    const own = custom.value[serial]
    return own ? { ...own } : defaults()
  }

  function persist(): void {
    saveJson(KEY, custom.value)
  }

  function save(serial: string, params: StreamSettings): void {
    custom.value = { ...custom.value, [serial]: normalizeStreamSettings(params, defaults()) }
    persist()
  }

  /** Back to the defaults of the settings page. */
  function reset(serial: string): void {
    if (!isCustom(serial)) return
    const next = { ...custom.value }
    delete next[serial]
    custom.value = next
    persist()
  }

  // the other windows (pop-outs) share this storage: follow their saves
  window.addEventListener('storage', (event) => {
    if (event.key === KEY) custom.value = readCustom()
  })

  return { custom, defaults, isCustom, paramsOf, save, reset }
})
