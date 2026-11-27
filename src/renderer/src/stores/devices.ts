import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import type { DeviceInfo } from '@shared/types'
import type { DeviceView } from '@/types'
import { loadJson, saveJson } from './storage'
import { mockDevices } from './mock'

interface KnownDevice {
  number: number
  model: string
  androidVersion: string
  connection: DeviceView['connection']
}

const KNOWN_KEY = 'scrctl.knownDevices'
const FIRST_NUMBER = 1001

export const useDevicesStore = defineStore('devices', () => {
  const known = ref<Record<string, KnownDevice>>(loadJson(KNOWN_KEY, {}))
  const live = ref<Record<string, DeviceInfo>>({})
  const mocks = ref<DeviceView[]>([])
  let started = false

  /** Remembered devices that are not connected right now are shown as offline. */
  const list = computed<DeviceView[]>(() => {
    const real = Object.entries(known.value).map(([serial, k]): DeviceView => {
      const info = live.value[serial]
      return {
        serial,
        number: k.number,
        state: info?.state ?? 'offline',
        rawState: info?.rawState ?? 'offline',
        model: info?.model || k.model,
        androidVersion: info?.androidVersion || k.androidVersion,
        connection: info?.connection ?? k.connection
      }
    })
    return [...real, ...mocks.value].sort((a, b) => a.number - b.number)
  })

  const bySerial = computed(() => new Map(list.value.map((d) => [d.serial, d])))
  const total = computed(() => list.value.length)
  const onlineCount = computed(() => list.value.filter((d) => d.state === 'online').length)

  function nextNumber(): number {
    const used = Object.values(known.value).map((k) => k.number)
    return used.length ? Math.max(...used) + 1 : FIRST_NUMBER
  }

  function applyLive(infos: DeviceInfo[]): void {
    const map: Record<string, DeviceInfo> = {}
    let changed = false
    for (const info of infos) {
      map[info.serial] = info
      const current = known.value[info.serial]
      const model = info.model || current?.model || info.serial
      if (!current) {
        known.value[info.serial] = {
          number: nextNumber(),
          model,
          androidVersion: info.androidVersion,
          connection: info.connection
        }
        changed = true
      } else if (
        current.model !== model ||
        (info.androidVersion && current.androidVersion !== info.androidVersion) ||
        current.connection !== info.connection
      ) {
        current.model = model
        current.androidVersion = info.androidVersion || current.androidVersion
        current.connection = info.connection
        changed = true
      }
    }
    live.value = map
    if (changed) saveJson(KNOWN_KEY, known.value)
  }

  async function init(): Promise<void> {
    if (started) return
    started = true
    if (window.scrctl.mock) {
      mocks.value = mockDevices()
      return
    }
    applyLive(await window.scrctl.devices.list())
    window.scrctl.devices.onChange(applyLive)
  }

  /** Forgets a device that is not connected. */
  function forget(serial: string): boolean {
    // adb still lists a device stuck in the "offline" state; that one is not connected, so it can be forgotten
    const info = live.value[serial]
    if (info && info.state !== 'offline') return false
    delete known.value[serial]
    saveJson(KNOWN_KEY, known.value)
    return true
  }

  return { list, bySerial, total, onlineCount, init, forget }
})
