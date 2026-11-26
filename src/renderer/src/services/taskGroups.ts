import { watch } from 'vue'
import type { TaskGroupInfo } from '@shared/types'
import { useGroupsStore } from '@/stores/groups'

let started = false

/**
 * Reports the device groups to the task engine, which resolves group targets of scheduled runs
 * with them. Only the main window does this: it is the one where groups are edited, so a task
 * window with an older copy can never overwrite them.
 */
export function startTaskGroupSync(): void {
  if (started) return
  started = true
  const groups = useGroupsStore()
  let timer: ReturnType<typeof setTimeout> | null = null

  function collect(): Record<string, TaskGroupInfo> {
    const result: Record<string, TaskGroupInfo> = {}
    for (const group of groups.groups) {
      result[group.id] = { name: group.name, serials: groups.devicesIn(group.id).map((d) => d.serial) }
    }
    return result
  }

  // the serialized result is the watch source: it depends on the groups, their assignments and the device list
  watch(
    () => JSON.stringify(collect()),
    (json) => {
      if (timer) clearTimeout(timer)
      timer = setTimeout(() => void window.scrctl.tasks.syncGroups(JSON.parse(json) as Record<string, TaskGroupInfo>), 300)
    },
    { immediate: true }
  )
}
