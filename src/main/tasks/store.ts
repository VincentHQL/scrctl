import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import type { TaskDef, TaskGroupInfo, TaskHistoryEntry } from '../../shared/types'

export interface PersistedTaskState {
  version: 1
  tasks: TaskDef[]
  history: TaskHistoryEntry[]
  groups: Record<string, TaskGroupInfo>
}

export function emptyTaskState(): PersistedTaskState {
  return { version: 1, tasks: [], history: [], groups: {} }
}

/** Reads the state; a missing or damaged file gives an empty state instead of blocking startup. */
export function loadTaskState(file: string): PersistedTaskState {
  try {
    const raw = JSON.parse(readFileSync(file, 'utf8')) as Partial<PersistedTaskState>
    return {
      version: 1,
      // older saves may lack deviceArgs / nextTaskId
      tasks: Array.isArray(raw.tasks)
        ? raw.tasks
            .filter((t) => t && typeof t.id === 'string')
            .map((t) => ({
              ...t,
              deviceArgs: t.deviceArgs && typeof t.deviceArgs === 'object' && !Array.isArray(t.deviceArgs) ? t.deviceArgs : {},
              nextTaskId: typeof t.nextTaskId === 'string' ? t.nextTaskId : ''
            }))
        : [],
      history: Array.isArray(raw.history) ? raw.history : [],
      groups: raw.groups && typeof raw.groups === 'object' ? raw.groups : {}
    }
  } catch {
    return emptyTaskState()
  }
}

/** Writes through a temp file, so a crash never leaves half a file behind. */
export function saveTaskState(file: string, state: PersistedTaskState): void {
  try {
    mkdirSync(dirname(file), { recursive: true })
    const temp = `${file}.tmp`
    writeFileSync(temp, JSON.stringify(state, null, 2))
    renameSync(temp, file)
  } catch (error) {
    console.error('failed to save tasks', error)
  }
}
