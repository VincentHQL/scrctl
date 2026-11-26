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
  const base = { project: SAMPLE_PROJECT, args: '{}', timeoutSeconds: 1800, retries: 0 }
  return {
    autostart: ['自动获客拓客 v2.1', '数据采集助手'],
    tasks: [
      {
        ...base,
        name: '自动获客拓客 v2.1',
        entry: 'src/main_flow.js',
        args: '{\n  "count": 30,\n  "keywords": ["美食", "探店"]\n}',
        target: { kind: 'group', groupId: 'g-douyin' },
        schedule: { kind: 'daily', enabled: true, time: '09:00' }
      },
      {
        ...base,
        name: '数据采集助手',
        entry: 'src/bezier_swipe.js',
        timeoutSeconds: 900,
        target: { kind: 'group', groupId: 'g-dm' },
        schedule: { kind: 'interval', enabled: true, everyMinutes: 60 }
      },
      {
        ...base,
        name: '私信自动回复',
        entry: 'src/main_flow.js',
        timeoutSeconds: 0,
        retries: 1,
        target: { kind: 'group', groupId: 'g-dm' },
        schedule: { kind: 'manual', enabled: false }
      },
      {
        ...base,
        name: '养号浏览任务',
        entry: 'src/main_flow.js',
        target: { kind: 'group', groupId: 'g-douyin' },
        schedule: { kind: 'daily', enabled: false, time: '20:30' }
      },
      {
        ...base,
        name: '新机验收脚本',
        entry: 'src/anti_ban_utils.js',
        timeoutSeconds: 600,
        target: { kind: 'group', groupId: 'g-new' },
        schedule: { kind: 'once', enabled: true, at: formatAt(tomorrow) }
      }
    ]
  }
}
