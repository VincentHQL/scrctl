import { defineStore } from 'pinia'
import { computed, ref, watch } from 'vue'
import { t } from '@/i18n'
import type { DeviceView, GroupSelection, StatusFilter, ViewMode } from '@/types'
import { useDevicesStore } from './devices'
import { useGroupsStore } from './groups'
import { loadJson, saveJson } from './storage'

const VIEW_KEY = 'scrctl.viewMode'

/** Search / filter / view state of the device wall and the devices that pass it. */
export const useFiltersStore = defineStore('filters', () => {
  const devices = useDevicesStore()
  const groups = useGroupsStore()

  const search = ref('')
  const selection = ref<GroupSelection>({ kind: 'all' })
  const osVersion = ref('all')
  const status = ref<StatusFilter>('all')
  const viewMode = ref<ViewMode>(loadJson<ViewMode>(VIEW_KEY, 'large'))
  watch(viewMode, (mode) => saveJson(VIEW_KEY, mode))

  /** Key used by the group <select> in the toolbar: all | ungrouped | g:<id> */
  const selectionKey = computed({
    get: () => (selection.value.kind === 'group' ? `g:${selection.value.id}` : selection.value.kind),
    set: (key: string) => {
      if (key === 'all' || key === 'ungrouped') selection.value = { kind: key }
      else if (key.startsWith('g:')) selection.value = { kind: 'group', id: key.slice(2) }
    }
  })

  const osVersions = computed(() =>
    [...new Set(devices.list.map((d) => d.androidVersion).filter(Boolean))].sort(
      (a, b) => Number(b) - Number(a)
    )
  )

  function matchesGroup(d: DeviceView): boolean {
    const sel = selection.value
    if (sel.kind === 'all') return true
    const gid = groups.groupOf(d.serial)
    if (sel.kind === 'ungrouped') return gid === null
    return gid !== null && groups.subtreeIds(sel.id).includes(gid)
  }

  const filtered = computed<DeviceView[]>(() => {
    const q = search.value.trim().toLowerCase()
    return devices.list.filter((d) => {
      if (!matchesGroup(d)) return false
      if (osVersion.value !== 'all' && d.androidVersion !== osVersion.value) return false
      if (status.value !== 'all' && d.state !== status.value) return false
      if (!q) return true
      return (
        d.serial.toLowerCase().includes(q) ||
        d.model.toLowerCase().includes(q) ||
        String(d.number).includes(q) ||
        d.connection.includes(q)
      )
    })
  })

  const selectionLabel = computed(() => {
    const sel = selection.value
    if (sel.kind === 'all') return t('sidebar.allDevices')
    if (sel.kind === 'ungrouped') return t('sidebar.ungrouped')
    return groups.byId.get(sel.id)?.name ?? t('sidebar.allDevices')
  })

  // a deleted group must not stay selected
  watch(
    () => groups.groups.length,
    () => {
      const sel = selection.value
      if (sel.kind === 'group' && !groups.byId.has(sel.id)) selection.value = { kind: 'all' }
    }
  )

  return { search, selection, selectionKey, osVersion, osVersions, status, viewMode, filtered, selectionLabel }
})
