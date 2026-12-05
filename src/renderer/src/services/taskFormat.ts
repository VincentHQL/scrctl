import { tr } from '@shared/i18n'
import type { TaskRunState, TaskTrigger } from '@shared/types'

export interface RunStateStyle {
  icon: string
  badge: string
  bar: string
}

export const RUN_STATE: Record<TaskRunState, RunStateStyle> = {
  pending: {
    icon: 'schedule',
    badge: 'border-amber-500/20 bg-amber-500/10 text-amber-400',
    bar: 'bg-amber-400'
  },
  preparing: {
    icon: 'upload',
    badge: 'border-sky-500/20 bg-sky-500/10 text-sky-400',
    bar: 'bg-sky-400'
  },
  running: {
    icon: 'play_circle',
    badge: 'border-blue-500/20 bg-blue-500/10 text-blue-400',
    bar: 'bg-blue-500'
  },
  succeeded: {
    icon: 'check_circle',
    badge: 'border-emerald-500/20 bg-emerald-500/10 text-emerald-400',
    bar: 'bg-emerald-500'
  },
  failed: {
    icon: 'error',
    badge: 'border-red-500/20 bg-red-500/10 text-red-400',
    bar: 'bg-red-500'
  },
  stopped: {
    icon: 'stop_circle',
    badge: 'border-slate-500/20 bg-slate-500/10 text-slate-400',
    bar: 'bg-slate-500'
  }
}

/** The label of a run state; looked up when it is shown so that it follows the language. */
export const runStateText = (state: TaskRunState): string => tr(`tasks.runState.${state}`)

export const triggerText = (trigger: TaskTrigger): string => tr(`tasks.trigger.${trigger}`)
export const TRIGGER_ICON: Record<TaskTrigger, string> = {
  manual: 'touch_app',
  schedule: 'schedule',
  retry: 'replay',
  chain: 'subdirectory_arrow_right'
}

const pad = (n: number): string => String(n).padStart(2, '0')

export function hm(date: Date): string {
  return `${pad(date.getHours())}:${pad(date.getMinutes())}`
}

/** `09:05:32` */
export function hms(iso: string): string {
  const d = new Date(iso)
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
}

function dayDiff(date: Date, now: Date): number {
  const a = new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime()
  const b = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()
  return Math.round((a - b) / 86_400_000)
}

/** `Today 21:00`, `Tomorrow 09:00`, `11-29 09:00` */
export function whenText(date: Date, now: Date = new Date()): string {
  const diff = dayDiff(date, now)
  const day =
    diff === 0
      ? tr('time.today')
      : diff === 1
        ? tr('time.tomorrow')
        : diff === -1
          ? tr('time.yesterday')
          : `${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
  return `${day} ${hm(date)}`
}

export function isToday(iso: string | null, now: Date = new Date()): boolean {
  return iso !== null && dayDiff(new Date(iso), now) === 0
}

/** `3m 12s`, `45s`, `1h 02m` */
export function durationText(startIso: string | null, endIso: string | null, now: Date = new Date()): string {
  if (!startIso) return '-'
  const end = endIso ? new Date(endIso) : now
  const seconds = Math.max(0, Math.round((end.getTime() - new Date(startIso).getTime()) / 1000))
  if (seconds < 60) return tr('time.seconds', { n: seconds })
  if (seconds < 3600) return tr('time.minSec', { m: Math.floor(seconds / 60), s: pad(seconds % 60) })
  return tr('time.hourMin', { h: Math.floor(seconds / 3600), m: pad(Math.floor((seconds % 3600) / 60)) })
}
