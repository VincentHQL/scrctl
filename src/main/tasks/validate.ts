import { tr } from '../../shared/i18n.ts'
import { validateSchedule } from '../../shared/schedule.ts'
import type { TaskInput, TaskSchedule, TaskTarget } from '../../shared/types'

const PROJECT_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,80}$/
export const MAX_ARGS_BYTES = 16 * 1024
export const MAX_TARGET_DEVICES = 500

/** The arguments as an object; null when the text is not a JSON object. */
export function parseArgs(text: string): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(text.trim() === '' ? '{}' : text)
    return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null
  } catch {
    return null
  }
}

/** An entry is a relative `.js` path that stays inside its project. */
export function isSafeEntry(entry: string): boolean {
  if (!entry || entry.startsWith('/') || entry.includes('\\') || entry.includes('\0')) return false
  if (entry.split('/').some((part) => part === '' || part === '.' || part === '..')) return false
  return entry.endsWith('.js')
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

  const schedule = input.schedule as TaskSchedule | undefined
  if (!schedule || typeof schedule !== 'object') return tr('taskCheck.pickSchedule')
  const scheduleError = validateSchedule(schedule)
  if (scheduleError) return scheduleError

  if (!Number.isInteger(input.timeoutSeconds) || input.timeoutSeconds < 0 || input.timeoutSeconds > 24 * 3600) {
    return tr('taskCheck.badTimeout')
  }
  if (!Number.isInteger(input.retries) || input.retries < 0 || input.retries > 3) return tr('taskCheck.badRetries')
  return null
}
