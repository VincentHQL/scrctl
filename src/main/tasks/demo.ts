import { tr } from '../../shared/i18n.ts'
import { formatAt } from '../../shared/schedule.ts'
import type { TaskInput } from '../../shared/types.ts'

const SAMPLE_PROJECT = 'SCR-DOUYIN-082'

/**
 * Demo tasks for `SCRCTL_MOCK=1`. The group ids are the ones of the renderer's demo groups
 * (stores/mock.ts), `autostart` names the tasks that start running on their own.
 */
export function demoTasks(now: Date): { tasks: TaskInput[]; autostart: string[] } {
  const tomorrow = new Date(now)
  tomorrow.setDate(tomorrow.getDate() + 1)
  tomorrow.setHours(10, 0, 0, 0)
  const names = [1, 2, 3, 4, 5].map((n) => tr(`demo.task${n}`))
  const keywords = [tr('demo.keyword1'), tr('demo.keyword2')].map((word) => JSON.stringify(word)).join(', ')
  const base = { project: SAMPLE_PROJECT, args: '{}', timeoutSeconds: 1800, retries: 0 }
  return {
    autostart: [names[0], names[1]],
    tasks: [
      {
        ...base,
        name: names[0],
        entry: 'src/main_flow.js',
        args: `{\n  "count": 30,\n  "keywords": [${keywords}]\n}`,
        target: { kind: 'group', groupId: 'g-douyin' },
        schedule: { kind: 'daily', enabled: true, time: '09:00' }
      },
      {
        ...base,
        name: names[1],
        entry: 'src/bezier_swipe.js',
        timeoutSeconds: 900,
        target: { kind: 'group', groupId: 'g-dm' },
        schedule: { kind: 'interval', enabled: true, everyMinutes: 60 }
      },
      {
        ...base,
        name: names[2],
        entry: 'src/main_flow.js',
        timeoutSeconds: 0,
        retries: 1,
        target: { kind: 'group', groupId: 'g-dm' },
        schedule: { kind: 'manual', enabled: false }
      },
      {
        ...base,
        name: names[3],
        entry: 'src/main_flow.js',
        target: { kind: 'group', groupId: 'g-douyin' },
        schedule: { kind: 'daily', enabled: false, time: '20:30' }
      },
      {
        ...base,
        name: names[4],
        entry: 'src/anti_ban_utils.js',
        timeoutSeconds: 600,
        target: { kind: 'group', groupId: 'g-new' },
        schedule: { kind: 'once', enabled: true, at: formatAt(tomorrow) }
      }
    ]
  }
}
