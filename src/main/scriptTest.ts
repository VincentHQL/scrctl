import { tr } from '../shared/i18n.ts'
import type { TaskDef, TaskLogLevel } from '../shared/types'
import { DeviceRuns } from './tasks/deviceRuns.ts'
import type { TaskRunner } from './tasks/runner.ts'
import { argsForDevice, isSafeEntry } from './tasks/validate.ts'

const PROJECT_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,80}$/

export interface ScriptTestRequest {
  project: string
  entry: string
  serial: string
}

/** The test run started from the script editor, so it can be stopped. */
let current: AbortController | null = null

/** Stops the test run from the editor, if one is going. */
export function stopScriptTest(): void {
  current?.abort('stop')
}

/**
 * Runs one script on one device with the script engine. The task arguments are empty, so the script
 * gets the defaults from its project.json. A second call is refused while the first is still going.
 */
export async function runScriptTest(
  request: ScriptTestRequest,
  runner: TaskRunner,
  log: (level: TaskLogLevel, text: string) => void,
  devices?: DeviceRuns
): Promise<{ ok: boolean; result: string }> {
  if (!PROJECT_PATTERN.test(request.project)) throw new Error(tr('script.invalidName', { name: request.project }))
  if (!isSafeEntry(request.entry)) throw new Error(tr('taskCheck.badEntry'))
  if (!request.serial || /[\s\u0000]/.test(request.serial)) throw new Error(tr('studio.log.badDevice'))
  if (!runner.info.available) throw new Error(runner.info.message)
  if (current) throw new Error(tr('studio.log.testBusy'))
  if (devices && !devices.claim(request.serial)) throw new Error(tr('studio.log.deviceBusy'))

  const controller = new AbortController()
  current = controller
  const task: TaskDef = {
    id: `studio-${Date.now().toString(36)}`,
    name: request.project,
    project: request.project,
    entry: request.entry,
    args: '{}',
    deviceArgs: {},
    target: { kind: 'devices', serials: [request.serial] },
    schedule: { kind: 'manual', enabled: false },
    timeoutSeconds: 0,
    retries: 0,
    nextTaskId: '',
    createdAt: new Date().toISOString()
  }
  try {
    return await runner.run({
      task,
      serial: request.serial,
      // same as a task run on this device: the script always learns its serial
      args: argsForDevice({}, undefined, request.serial),
      signal: controller.signal,
      running: () => undefined,
      progress: () => undefined,
      log
    })
  } catch (error) {
    if (controller.signal.aborted) return { ok: false, result: tr('studio.log.testStopped') }
    throw error
  } finally {
    devices?.release(request.serial)
    if (current === controller) current = null
  }
}
