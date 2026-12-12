import { defineStore } from 'pinia'
import { computed, ref, watch } from 'vue'
import {
  isTaskRunActive,
  type TaskDef,
  type TaskInput,
  type TaskRunView,
  type TaskSnapshot,
  type TaskStartResult,
  type TaskView
} from '@shared/types'
import { t, tn } from '@/i18n'
import { isToday } from '@/services/taskFormat'
import { useDevicesStore } from '@/stores/devices'
import { scriptError } from '@/stores/scripts'
import { loadJson, saveJson } from '@/stores/storage'
import { useUiStore } from '@/stores/ui'

/** sizes of the resizable areas of the tasks window, in CSS pixels */
export interface TasksLayout {
  /** width of the task list */
  list: number
  /** height of the log under the run list */
  log: number
}

export const TASKS_LAYOUT_DEFAULTS: TasksLayout = { list: 300, log: 280 }
const LAYOUT_KEY = 'scrctl.tasks.layout'

function savedLayout(): TasksLayout {
  const saved = loadJson<Partial<Record<keyof TasksLayout, unknown>>>(LAYOUT_KEY, {})
  const pick = (key: keyof TasksLayout): number => {
    const value = saved[key]
    return typeof value === 'number' && Number.isFinite(value) ? value : TASKS_LAYOUT_DEFAULTS[key]
  }
  return { list: pick('list'), log: pick('log') }
}

function emptySnapshot(): TaskSnapshot {
  return {
    tasks: [],
    runs: [],
    history: [],
    groups: {},
    runner: { available: true, simulated: false, message: '' },
    maxConcurrent: 8
  }
}

/**
 * Mirror of the task engine in the main process, shared by every window. The engine owns the
 * state; this store only reads snapshots and sends commands.
 */
export const useTasksStore = defineStore('tasks', () => {
  const snapshot = ref<TaskSnapshot>(emptySnapshot())
  const ready = ref(false)
  const layout = ref<TasksLayout>(savedLayout())
  watch(layout, (value) => saveJson(LAYOUT_KEY, value), { deep: true })

  function resetLayout(key: keyof TasksLayout): void {
    layout.value[key] = TASKS_LAYOUT_DEFAULTS[key]
  }
  let started = false

  async function init(): Promise<void> {
    if (started) return
    started = true
    snapshot.value = await window.scrctl.tasks.snapshot()
    ready.value = true
    window.scrctl.tasks.onChange((next) => {
      snapshot.value = next
    })
  }

  const tasks = computed(() => snapshot.value.tasks)
  const tasksById = computed(() => new Map(tasks.value.map((t) => [t.id, t])))
  const history = computed(() => snapshot.value.history)
  const groups = computed(() => snapshot.value.groups)
  const runner = computed(() => snapshot.value.runner)

  const runsByTask = computed(() => {
    const map = new Map<string, TaskRunView[]>()
    for (const run of snapshot.value.runs) {
      const list = map.get(run.taskId)
      if (list) list.push(run)
      else map.set(run.taskId, [run])
    }
    return map
  })

  function runsOf(taskId: string): TaskRunView[] {
    return runsByTask.value.get(taskId) ?? []
  }

  function activeCount(taskId: string): number {
    return runsOf(taskId).filter((r) => isTaskRunActive(r.state)).length
  }

  /** Name of the task running on a device (the one that is actually running wins over queued ones). */
  const activeBySerial = computed(() => {
    const map = new Map<string, { name: string; rank: number }>()
    for (const run of snapshot.value.runs) {
      if (!isTaskRunActive(run.state)) continue
      const rank = run.state === 'running' ? 2 : run.state === 'preparing' ? 1 : 0
      const current = map.get(run.serial)
      if (!current || rank > current.rank) map.set(run.serial, { name: tasksById.value.get(run.taskId)?.name ?? run.taskId, rank })
    }
    return map
  })

  function taskOf(serial: string): string | null {
    return activeBySerial.value.get(serial)?.name ?? null
  }

  /** Number of tasks that have something running or waiting. */
  const runningCount = computed(() => new Set(snapshot.value.runs.filter((r) => isTaskRunActive(r.state)).map((r) => r.taskId)).size)

  const stats = computed(() => {
    const runs = snapshot.value.runs
    return {
      running: runs.filter((r) => r.state === 'running' || r.state === 'preparing').length,
      pending: runs.filter((r) => r.state === 'pending').length,
      succeededToday: runs.filter((r) => r.state === 'succeeded' && isToday(r.finishedAt)).length,
      failedToday: runs.filter((r) => r.state === 'failed' && isToday(r.finishedAt)).length
    }
  })

  /** The scheduled task that starts next. */
  const nextScheduled = computed<{ task: TaskView; at: Date } | null>(() => {
    let best: { task: TaskView; at: Date } | null = null
    for (const task of tasks.value) {
      if (!task.nextRunAt) continue
      const at = new Date(task.nextRunAt)
      if (!best || at < best.at) best = { task, at }
    }
    return best
  })

  /* ---- commands ---- */

  const ui = useUiStore()

  async function guarded<T>(job: () => Promise<T>): Promise<T | undefined> {
    try {
      return await job()
    } catch (error) {
      ui.notify(scriptError(error), 'error')
      return undefined
    }
  }

  function startedText(result: TaskStartResult): string {
    const skipped = result.skipped.length ? tn('tasks.store.startedSkipped', result.skipped.length) : ''
    return tn('tasks.store.started', result.started.length, { skipped })
  }

  /** Throws a readable error, so the editor can show it next to the form. */
  async function save(input: TaskInput): Promise<TaskDef> {
    try {
      const saved = await window.scrctl.tasks.save(input)
      snapshot.value = await window.scrctl.tasks.snapshot()
      return saved
    } catch (error) {
      throw new Error(scriptError(error))
    }
  }

  async function run(id: string, serials?: string[]): Promise<boolean> {
    const result = await guarded(() => window.scrctl.tasks.run(id, serials))
    if (result) ui.notify(startedText(result), 'success')
    return Boolean(result)
  }

  async function retryFailed(id: string): Promise<void> {
    const result = await guarded(() => window.scrctl.tasks.retryFailed(id))
    if (result) ui.notify(startedText(result), 'success')
  }

  const stop = (id: string, serials?: string[]): Promise<unknown> => guarded(() => window.scrctl.tasks.stop(id, serials))
  const stopAll = (): Promise<unknown> => guarded(() => window.scrctl.tasks.stopAll())
  const clearFinished = (id: string): Promise<unknown> => guarded(() => window.scrctl.tasks.clearFinished(id))
  const setScheduleEnabled = (id: string, enabled: boolean): Promise<unknown> =>
    guarded(() => window.scrctl.tasks.setScheduleEnabled(id, enabled))

  async function duplicate(id: string): Promise<TaskDef | undefined> {
    return guarded(() => window.scrctl.tasks.duplicate(id))
  }

  async function remove(id: string): Promise<boolean> {
    return (await guarded(() => window.scrctl.tasks.remove(id).then(() => true))) ?? false
  }

  async function exportLog(id: string, serial?: string): Promise<void> {
    const path = await guarded(() => window.scrctl.tasks.exportLog(id, serial))
    if (path) ui.notify(t('tasks.store.logExported', { path }), 'success')
  }

  /** Label used in the task window: model and the stable number, or the serial of a forgotten device. */
  function deviceLabel(serial: string): { name: string; number: number | null } {
    const device = useDevicesStore().bySerial.get(serial)
    return { name: device?.model || serial, number: device?.number ?? null }
  }

  return {
    snapshot,
    ready,
    layout,
    resetLayout,
    tasks,
    tasksById,
    history,
    groups,
    runner,
    stats,
    nextScheduled,
    runningCount,
    init,
    runsOf,
    activeCount,
    taskOf,
    save,
    run,
    retryFailed,
    stop,
    stopAll,
    clearFinished,
    setScheduleEnabled,
    duplicate,
    remove,
    exportLog,
    deviceLabel
  }
})
