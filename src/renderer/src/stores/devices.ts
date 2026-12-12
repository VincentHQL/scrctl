import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import type { DeviceInfo } from '@shared/types'
import type { DeviceView } from '@/types'
import { loadJson, saveJson } from '@/stores/storage'
import { mockDevices } from '@/stores/mock'
import { useGroupsStore } from '@/stores/groups'

/** the serial of a device connected with `adb connect`: ip:port */
const WIFI_SERIAL_RE = /^(\d{1,3}(?:\.\d{1,3}){3}):(\d{1,5})$/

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

  /**
   * The wireless debugging port changes whenever it is switched off and on, so the same phone comes back as
   * a new serial (same IP, other port). Moves the remembered entry (number, group) of the old serial that is
   * not connected to the new one, instead of listing the phone twice.
   */
  function adoptRenamed(serial: string, live: Record<string, DeviceInfo>): void {
    const match = WIFI_SERIAL_RE.exec(serial)
    if (!match || known.value[serial]) return
    const old = Object.keys(known.value).find((key) => {
      const other = WIFI_SERIAL_RE.exec(key)
      return other?.[1] === match[1] && key !== serial && !live[key]
    })
    if (!old) return
    known.value[serial] = known.value[old]
    delete known.value[old]
    // tasks keep their targets and overrides with the device; the call is harmless when a task never had this serial
    void window.scrctl.tasks.renameDevice(old, serial).catch(() => undefined)
    const groups = useGroupsStore()
    const group = groups.groupOf(old)
    if (group) {
      groups.assign([old], null)
      groups.assign([serial], group)
    }
  }

  function applyLive(infos: DeviceInfo[]): void {
    const map: Record<string, DeviceInfo> = {}
    for (const info of infos) map[info.serial] = info
    let changed = false
    for (const info of infos) {
      if (!known.value[info.serial]) {
        adoptRenamed(info.serial, map)
        if (known.value[info.serial]) changed = true
      }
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
