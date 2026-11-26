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
  if (!name) return '请填写任务名称'
  if (name.length > 60) return '任务名称不能超过 60 个字符'
  if (typeof input.project !== 'string' || !PROJECT_PATTERN.test(input.project)) return '请选择脚本工程'
  if (typeof input.entry !== 'string' || !isSafeEntry(input.entry)) return '入口文件必须是工程内的 .js 文件'
  if (typeof input.args !== 'string' || input.args.length > MAX_ARGS_BYTES) return '运行参数过长'
  if (!parseArgs(input.args)) return '运行参数必须是 JSON 对象'

  const target = input.target as TaskTarget | undefined
  if (target?.kind === 'group') {
    if (typeof target.groupId !== 'string' || !target.groupId) return '请选择设备分组'
  } else if (target?.kind === 'devices') {
    if (!Array.isArray(target.serials) || target.serials.some((s) => typeof s !== 'string' || !s)) return '设备列表无效'
    if (!target.serials.length) return '请至少选择一台设备'
    if (target.serials.length > MAX_TARGET_DEVICES) return `一个任务最多 ${MAX_TARGET_DEVICES} 台设备`
  } else {
    return '请选择目标设备'
  }

  const schedule = input.schedule as TaskSchedule | undefined
  if (!schedule || typeof schedule !== 'object') return '请选择调度方式'
  const scheduleError = validateSchedule(schedule)
  if (scheduleError) return scheduleError

  if (!Number.isInteger(input.timeoutSeconds) || input.timeoutSeconds < 0 || input.timeoutSeconds > 24 * 3600) {
    return '超时时间无效'
  }
  if (!Number.isInteger(input.retries) || input.retries < 0 || input.retries > 3) return '重试次数需要在 0 到 3 之间'
  return null
}
