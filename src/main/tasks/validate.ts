import { tr } from '../../shared/i18n.ts'
import { validateSchedule } from '../../shared/schedule.ts'
import type { TaskDef, TaskDeviceArgs, TaskInput, TaskSchedule, TaskTarget } from '../../shared/types'

const PROJECT_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,80}$/
export const MAX_ARGS_BYTES = 16 * 1024
export const MAX_DEVICE_ARGS_BYTES = 256 * 1024
export const MAX_TARGET_DEVICES = 500
/** Set by the runner on every run: the device serial the script runs on. Scripts read it from execArgv. */
export const SERIAL_ARG = '_serial'

/** The arguments as an object; null when the text is not a JSON object. */
export function parseArgs(text: string): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(text.trim() === '' ? '{}' : text)
    return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null
  } catch {
    return null
  }
}

/**
 * The arguments one device gets: the task arguments, with that device's overrides applied on top
 * (top level keys, same as the engine's merge of project.json and the arguments file). The serial
 * is set last, so an override cannot change which device the script believes it runs on.
 */
export function argsForDevice(
  args: Record<string, unknown>,
  overrides: Record<string, unknown> | undefined,
  serial: string
): Record<string, unknown> {
  return { ...args, ...(overrides ?? {}), [SERIAL_ARG]: serial }
}

/** An entry is a relative `.js` path that stays inside its project. */
export function isSafeEntry(entry: string): boolean {
  if (!entry || entry.startsWith('/') || entry.includes('\\') || entry.includes('\0')) return false
  if (entry.split('/').some((part) => part === '' || part === '.' || part === '..')) return false
  return entry.endsWith('.js')
}

/**
 * Overrides are a JSON object keyed by serial; each value is a JSON object. A serial must be one of the
 * target devices when the target lists devices. For a group target the members are only known in the
 * window, so only the shape is checked here.
 */
export function validateDeviceArgs(deviceArgs: unknown, target: TaskTarget | undefined): string | null {
  if (!deviceArgs || typeof deviceArgs !== 'object' || Array.isArray(deviceArgs)) return tr('taskCheck.deviceArgsNotObject')
  if (JSON.stringify(deviceArgs).length > MAX_DEVICE_ARGS_BYTES) return tr('taskCheck.deviceArgsTooLong')
  const entries = Object.entries(deviceArgs as Record<string, unknown>)
  if (entries.length > MAX_TARGET_DEVICES) return tr('taskCheck.deviceArgsTooMany', { max: MAX_TARGET_DEVICES })
  for (const [serial, value] of entries) {
    if (!serial) return tr('taskCheck.deviceArgsNoSerial')
    if (!value || typeof value !== 'object' || Array.isArray(value)) return tr('taskCheck.deviceArgsNotObjectFor', { serial })
    if (JSON.stringify(value).length > MAX_ARGS_BYTES) return tr('taskCheck.argsTooLong')
    if (target?.kind === 'devices' && !target.serials.includes(serial)) return tr('taskCheck.deviceArgsNotTarget', { serial })
  }
  return null
}

/** null when the input is acceptable, otherwise the message shown to the user. */
export function validateTaskInput(input: TaskInput): string | null {
  const name = typeof input.name === 'string' ? input.name.trim() : ''
  if (!name) return tr('taskCheck.nameRequired')
  if (name.length > 60) return tr('taskCheck.nameTooLong', { max: 60 })
  if (typeof input.project !== 'string' || !PROJECT_PATTERN.test(input.project)) return tr('taskCheck.pickProject')
  if (typeof input.entry !== 'string' || !isSafeEntry(input.entry)) return tr('taskCheck.badEntry')
  if (typeof input.args !== 'string' || input.args.length > MAX_ARGS_BYTES) return tr('taskCheck.argsTooLong')
  if (!parseArgs(input.args)) return tr('taskCheck.argsNotObject')

  const target = input.target as TaskTarget | undefined
  if (target?.kind === 'group') {
    if (typeof target.groupId !== 'string' || !target.groupId) return tr('taskCheck.pickGroup')
  } else if (target?.kind === 'devices') {
    if (!Array.isArray(target.serials) || target.serials.some((s) => typeof s !== 'string' || !s)) return tr('taskCheck.badDeviceList')
    if (!target.serials.length) return tr('taskCheck.noDevice')
    if (target.serials.length > MAX_TARGET_DEVICES) return tr('taskCheck.tooManyDevices', { max: MAX_TARGET_DEVICES })
  } else {
    return tr('taskCheck.pickTarget')
  }

  const deviceArgsError = validateDeviceArgs(input.deviceArgs ?? {}, target)
  if (deviceArgsError) return deviceArgsError

  const schedule = input.schedule as TaskSchedule | undefined
  if (!schedule || typeof schedule !== 'object') return tr('taskCheck.pickSchedule')
  const scheduleError = validateSchedule(schedule)
  if (scheduleError) return scheduleError

  if (!Number.isInteger(input.timeoutSeconds) || input.timeoutSeconds < 0 || input.timeoutSeconds > 24 * 3600) {
    return tr('taskCheck.badTimeout')
  }
  if (!Number.isInteger(input.retries) || input.retries < 0 || input.retries > 3) return tr('taskCheck.badRetries')
  if (input.nextTaskId !== undefined && typeof input.nextTaskId !== 'string') return tr('taskCheck.badNextTask')
  return null
}

/**
 * Ensures `nextTaskId` names an existing task (when set), is not self, and does not form a cycle
 * through other tasks' next links. `currentId` is the task being saved (undefined for a new one).
 */
export function validateNextTaskId(
  nextTaskId: string | undefined,
  currentId: string | undefined,
  tasks: TaskDef[]
): string | null {
  const next = typeof nextTaskId === 'string' ? nextTaskId.trim() : ''
  if (!next) return null
  if (currentId && next === currentId) return tr('taskCheck.nextTaskSelf')
  const byId = new Map(tasks.map((t) => [t.id, t]))
  if (!byId.has(next)) return tr('taskCheck.nextTaskMissing')
  // walk from `next` as if current already pointed there
  const seen = new Set<string>()
  if (currentId) seen.add(currentId)
  let cursor: string | undefined = next
  while (cursor) {
    if (seen.has(cursor)) return tr('taskCheck.nextTaskCycle')
    seen.add(cursor)
    cursor = byId.get(cursor)?.nextTaskId || undefined
  }
  return null
}

/** Empty string when unset. */
export function cleanNextTaskId(nextTaskId: string | undefined): string {
  return typeof nextTaskId === 'string' ? nextTaskId.trim() : ''
}

/** The overrides as they are stored: serials without any entry are dropped. */
export function cleanDeviceArgs(deviceArgs: TaskDeviceArgs | undefined): TaskDeviceArgs {
  return Object.fromEntries(Object.entries(deviceArgs ?? {}).filter(([, value]) => Object.keys(value).length > 0))
}
