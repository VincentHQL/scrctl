import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  dailyAt,
  formatAt,
  isDue,
  nextRunAt,
  parseAt,
  scheduleText,
  upcomingRuns,
  validateSchedule
} from '../src/shared/schedule.ts'
import type { TaskSchedule } from '../src/shared/types.ts'

const at = (y: number, mo: number, d: number, h = 0, mi = 0): Date => new Date(y, mo - 1, d, h, mi, 0, 0)

test('parseAt only accepts real local date times', () => {
  assert.deepEqual(parseAt('2026-11-27T10:00'), at(2026, 11, 27, 10, 0))
  assert.equal(parseAt('2026-02-30T10:00'), null)
  assert.equal(parseAt('2026-11-27 10:00'), null)
  assert.equal(parseAt('2026-11-27T24:00'), null)
  assert.equal(parseAt(undefined), null)
  assert.equal(formatAt(at(2026, 1, 5, 9, 7)), '2026-01-05T09:07')
})

test('validateSchedule explains what is wrong', () => {
  assert.equal(validateSchedule({ kind: 'manual', enabled: false }), null)
  assert.ok(validateSchedule({ kind: 'once', enabled: true }))
  assert.equal(validateSchedule({ kind: 'once', enabled: true, at: '2026-11-27T10:00' }), null)
  assert.ok(validateSchedule({ kind: 'interval', enabled: true, everyMinutes: 0 }))
  assert.ok(validateSchedule({ kind: 'interval', enabled: true, everyMinutes: 1.5 }))
  assert.equal(validateSchedule({ kind: 'interval', enabled: true, everyMinutes: 60 }), null)
  assert.ok(validateSchedule({ kind: 'daily', enabled: true, time: '25:00' }))
  assert.equal(validateSchedule({ kind: 'daily', enabled: true, time: '09:30' }), null)
})

test('manual and disabled schedules are never due and have no next run', () => {
  const now = at(2026, 11, 26, 9, 0)
  const disabled: TaskSchedule = { kind: 'daily', enabled: false, time: '09:00' }
  assert.equal(isDue({ kind: 'manual', enabled: true }, null, now), false)
  assert.equal(isDue(disabled, null, now), false)
  assert.equal(nextRunAt(disabled, null, now), null)
  assert.equal(nextRunAt({ kind: 'manual', enabled: true }, null, now), null)
})

test('interval: first run right away, then every N minutes', () => {
  const schedule: TaskSchedule = { kind: 'interval', enabled: true, everyMinutes: 60 }
  const now = at(2026, 11, 26, 20, 12)
  assert.equal(isDue(schedule, null, now), true)
  assert.deepEqual(nextRunAt(schedule, null, now), now)

  const last = at(2026, 11, 26, 20, 0)
  assert.equal(isDue(schedule, last, now), false)
  assert.deepEqual(nextRunAt(schedule, last, now), at(2026, 11, 26, 21, 0))
  assert.equal(isDue(schedule, last, at(2026, 11, 26, 21, 0)), true)
})

test('once: due after its time until it has run, never again', () => {
  const schedule: TaskSchedule = { kind: 'once', enabled: true, at: '2026-11-27T10:00' }
  assert.equal(isDue(schedule, null, at(2026, 11, 27, 9, 59)), false)
  assert.equal(isDue(schedule, null, at(2026, 11, 27, 10, 0)), true)
  assert.equal(isDue(schedule, at(2026, 11, 27, 10, 0), at(2026, 11, 27, 10, 5)), false)
  assert.deepEqual(nextRunAt(schedule, null, at(2026, 11, 26, 20, 0)), at(2026, 11, 27, 10, 0))
  assert.equal(nextRunAt(schedule, at(2026, 11, 27, 10, 0), at(2026, 11, 27, 10, 5)), null)
})

test('daily: runs within ten minutes after its time, otherwise waits for tomorrow', () => {
  const schedule: TaskSchedule = { kind: 'daily', enabled: true, time: '09:00' }
  assert.equal(isDue(schedule, null, at(2026, 11, 26, 8, 59)), false)
  assert.equal(isDue(schedule, null, at(2026, 11, 26, 9, 0)), true)
  assert.equal(isDue(schedule, null, at(2026, 11, 26, 9, 9)), true)
  // the app was not running at 09:00, a late start does not replay the run
  assert.equal(isDue(schedule, null, at(2026, 11, 26, 9, 11)), false)
  assert.equal(isDue(schedule, at(2026, 11, 26, 9, 0), at(2026, 11, 26, 9, 5)), false)
  assert.equal(isDue(schedule, at(2026, 11, 26, 9, 0), at(2026, 11, 27, 9, 0)), true)

  assert.deepEqual(nextRunAt(schedule, null, at(2026, 11, 26, 8, 0)), at(2026, 11, 26, 9, 0))
  assert.deepEqual(nextRunAt(schedule, null, at(2026, 11, 26, 20, 12)), at(2026, 11, 27, 9, 0))
  assert.deepEqual(nextRunAt(schedule, at(2026, 11, 26, 9, 0), at(2026, 11, 26, 9, 5)), at(2026, 11, 27, 9, 0))
})

test('upcomingRuns previews the next start times', () => {
  const now = at(2026, 11, 26, 20, 12)
  assert.deepEqual(upcomingRuns({ kind: 'daily', enabled: true, time: '09:00' }, now, 3), [
    at(2026, 11, 27, 9, 0),
    at(2026, 11, 28, 9, 0),
    at(2026, 11, 29, 9, 0)
  ])
  assert.deepEqual(upcomingRuns({ kind: 'daily', enabled: true, time: '21:00' }, now, 2), [
    at(2026, 11, 26, 21, 0),
    at(2026, 11, 27, 21, 0)
  ])
  assert.deepEqual(upcomingRuns({ kind: 'interval', enabled: true, everyMinutes: 30 }, now, 3), [
    at(2026, 11, 26, 20, 12),
    at(2026, 11, 26, 20, 42),
    at(2026, 11, 26, 21, 12)
  ])
  assert.deepEqual(upcomingRuns({ kind: 'once', enabled: true, at: '2026-11-27T10:00' }, now, 3), [at(2026, 11, 27, 10, 0)])
  assert.deepEqual(upcomingRuns({ kind: 'manual', enabled: false }, now, 3), [])
  assert.deepEqual(upcomingRuns({ kind: 'daily', enabled: false, time: '09:00' }, now, 3), [])
})

test('dailyAt and scheduleText', () => {
  assert.deepEqual(dailyAt('09:30', at(2026, 11, 26, 20, 12)), at(2026, 11, 26, 9, 30))
  assert.equal(dailyAt('9:30', at(2026, 11, 26)), null)
  assert.equal(scheduleText({ kind: 'manual', enabled: false }), '仅手动')
  assert.equal(scheduleText({ kind: 'daily', enabled: true, time: '09:00' }), '每天 09:00')
  assert.equal(scheduleText({ kind: 'interval', enabled: true, everyMinutes: 60 }), '每 60 分钟')
  assert.equal(scheduleText({ kind: 'once', enabled: true, at: '2026-11-27T10:00' }), '一次 · 11-27 10:00')
})
