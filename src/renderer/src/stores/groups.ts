import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import type { DeviceView, Group } from '@/types'
import { loadJson, saveJson } from '@/stores/storage'
import { mockAssignments, mockGroups } from '@/stores/mock'
import { useDevicesStore } from '@/stores/devices'

const GROUPS_KEY = 'scrctl.groups'
const ASSIGN_KEY = 'scrctl.groupAssignments'

export interface GroupNode extends Group {
  children: GroupNode[]
}

export const useGroupsStore = defineStore('groups', () => {
  const mock = window.scrctl.mock
  const groups = ref<Group[]>(mock ? mockGroups() : loadJson<Group[]>(GROUPS_KEY, []))
  const assignments = ref<Record<string, string>>(mock ? {} : loadJson(ASSIGN_KEY, {}))
  let mockSeeded = false

  function persist(): void {
    if (mock) return
    saveJson(GROUPS_KEY, groups.value)
    saveJson(ASSIGN_KEY, assignments.value)
  }

  /** Assigns the demo devices to the demo groups once they are known. */
  function seedMock(devices: DeviceView[]): void {
    if (!mock || mockSeeded || !devices.length) return
    mockSeeded = true
    assignments.value = mockAssignments(devices)
  }

  const tree = computed<GroupNode[]>(() => {
    const nodes = new Map<string, GroupNode>(groups.value.map((g) => [g.id, { ...g, children: [] }]))
    const roots: GroupNode[] = []
    for (const node of nodes.values()) {
      const parent = node.parentId ? nodes.get(node.parentId) : undefined
      if (parent) parent.children.push(node)
      else roots.push(node)
    }
    return roots
  })

  const byId = computed(() => new Map(groups.value.map((g) => [g.id, g])))

  /** The group and all of its descendants. */
  function subtreeIds(id: string): string[] {
    const result = [id]
    for (const g of groups.value) {
      if (g.parentId === id) result.push(...subtreeIds(g.id))
    }
    return result
  }

  function groupOf(serial: string): string | null {
    const id = assignments.value[serial]
    return id && byId.value.has(id) ? id : null
  }

  function devicesIn(id: string): DeviceView[] {
    const ids = new Set(subtreeIds(id))
    return useDevicesStore().list.filter((d) => {
      const g = groupOf(d.serial)
      return g !== null && ids.has(g)
    })
  }

  /** "online/total" counters shown next to every group. */
  function counts(id: string): { online: number; total: number } {
    const members = devicesIn(id)
    return { online: members.filter((d) => d.state === 'online').length, total: members.length }
  }

  const ungroupedCount = computed(
    () => useDevicesStore().list.filter((d) => groupOf(d.serial) === null).length
  )

  function add(name: string, parentId: string | null = null): string {
    const id = `g-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`
    groups.value.push({ id, name: name.trim(), parentId })
    persist()
    return id
  }

  function rename(id: string, name: string): void {
    const group = groups.value.find((g) => g.id === id)
    if (group && name.trim()) {
      group.name = name.trim()
      persist()
    }
  }

  /** Removes the group and its subgroups; their devices become ungrouped. */
  function remove(id: string): void {
    const ids = new Set(subtreeIds(id))
    groups.value = groups.value.filter((g) => !ids.has(g.id))
    for (const [serial, gid] of Object.entries(assignments.value)) {
      if (ids.has(gid)) delete assignments.value[serial]
    }
    persist()
  }

  function assign(serials: string[], id: string | null): void {
    for (const serial of serials) {
      if (id) assignments.value[serial] = id
      else delete assignments.value[serial]
    }
    persist()
  }

  return { groups, tree, byId, ungroupedCount, seedMock, subtreeIds, groupOf, devicesIn, counts, add, rename, remove, assign }
})
