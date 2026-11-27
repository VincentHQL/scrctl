import { tr } from './i18n.ts'
import type { TaskSchedule } from './types'

/** A daily run is skipped when the app was not running within this window after its time (as in QtScrcpy). */
export const DAILY_WINDOW_MS = 10 * 60_000

const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/
const AT_RE = /^(\d{4})-(\d{2})-(\d{2})T([01]\d|2[0-3]):([0-5]\d)$/

/** Parses a local `YYYY-MM-DDTHH:mm`; null when it is malformed or not a real date. */
export function parseAt(at: string | undefined): Date | null {
  const match = at ? AT_RE.exec(at) : null
  if (!match) return null
  const [, y, mo, d, h, mi] = match.map(Number)
  const date = new Date(y, mo - 1, d, h, mi, 0, 0)
  return date.getFullYear() === y && date.getMonth() === mo - 1 && date.getDate() === d ? date : null
}

const pad = (n: number): string => String(n).padStart(2, '0')

export function formatAt(date: Date): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`
}

/** `time` (HH:mm) on the calendar day of `base`; null when the time is malformed. */
export function dailyAt(time: string | undefined, base: Date): Date | null {
  const match = time ? TIME_RE.exec(time) : null
  if (!match) return null
  const date = new Date(base)
  date.setHours(Number(match[1]), Number(match[2]), 0, 0)
  return date
}

/** null when the schedule is usable. */
export function validateSchedule(schedule: TaskSchedule): string | null {
  switch (schedule.kind) {
    case 'manual':
      return null
    case 'once':
      return parseAt(schedule.at) ? null : tr('schedule.invalidAt')
    case 'interval': {
      const every = schedule.everyMinutes
      return Number.isInteger(every) && (every as number) >= 1 && (every as number) <= 7 * 24 * 60
        ? null
        : tr('schedule.invalidInterval')
    }
    case 'daily':
      return TIME_RE.test(schedule.time ?? '') ? null : tr('schedule.invalidDaily')
    default:
      return tr('schedule.unknownKind')
  }
}

function active(schedule: TaskSchedule): boolean {
  return schedule.kind !== 'manual' && schedule.enabled
}

/** Whether the scheduler should start the task now. `last` is when it last started on schedule. */
export function isDue(schedule: TaskSchedule, last: Date | null, now: Date): boolean {
  if (!active(schedule) || validateSchedule(schedule)) return false
  switch (schedule.kind) {
    case 'once': {
      const at = parseAt(schedule.at) as Date
      return now >= at && (!last || last < at)
    }
    case 'interval':
      return !last || now.getTime() - last.getTime() >= (schedule.everyMinutes as number) * 60_000
    case 'daily': {
      const at = dailyAt(schedule.time, now) as Date
      return now >= at && now.getTime() - at.getTime() < DAILY_WINDOW_MS && (!last || last < at)
    }
    default:
      return false
  }
}

/** The next time the scheduler starts the task; null for manual, disabled or finished schedules. */
export function nextRunAt(schedule: TaskSchedule, last: Date | null, now: Date): Date | null {
  if (!active(schedule) || validateSchedule(schedule)) return null
  switch (schedule.kind) {
    case 'once': {
      const at = parseAt(schedule.at) as Date
      return !last || last < at ? at : null
    }
    case 'interval':
      // the first run happens as soon as the schedule is enabled
      return last ? new Date(last.getTime() + (schedule.everyMinutes as number) * 60_000) : now
    case 'daily': {
      const today = dailyAt(schedule.time, now) as Date
      const dueNow = now >= today && now.getTime() - today.getTime() < DAILY_WINDOW_MS && (!last || last < today)
      if (now < today || dueNow) return today
      const tomorrow = new Date(today)
      tomorrow.setDate(tomorrow.getDate() + 1)
      return tomorrow
    }
    default:
      return null
  }
}

/** Upcoming start times of a schedule that has not run yet, for the editor preview. */
export function upcomingRuns(schedule: TaskSchedule, now: Date, count: number): Date[] {
  if (!active(schedule) || validateSchedule(schedule)) return []
  switch (schedule.kind) {
    case 'once':
      return [parseAt(schedule.at) as Date]
    case 'interval': {
      const step = (schedule.everyMinutes as number) * 60_000
      return Array.from({ length: count }, (_, i) => new Date(now.getTime() + i * step))
    }
    case 'daily': {
      const first = dailyAt(schedule.time, now) as Date
      if (first <= now) first.setDate(first.getDate() + 1)
      return Array.from({ length: count }, (_, i) => {
        const date = new Date(first)
        date.setDate(date.getDate() + i)
        return date
      })
    }
    default:
      return []
  }
}

export function scheduleText(schedule: TaskSchedule): string {
  switch (schedule.kind) {
    case 'once': {
      const at = parseAt(schedule.at)
      return at
        ? tr('schedule.onceAt', { date: `${pad(at.getMonth() + 1)}-${pad(at.getDate())} ${pad(at.getHours())}:${pad(at.getMinutes())}` })
        : tr('schedule.once')
    }
    case 'interval':
      return tr('schedule.every', { n: schedule.everyMinutes ?? '?' })
    case 'daily':
      return tr('schedule.daily', { time: schedule.time ?? '??:??' })
    default:
      return tr('schedule.manualOnly')
  }
}
