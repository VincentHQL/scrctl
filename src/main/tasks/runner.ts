import { tr } from '../../shared/i18n.ts'
import type { TaskDef, TaskLogLevel, TaskRunnerInfo } from '../../shared/types'

/** What a runner gets for one task on one device. */
export interface TaskRunContext {
  task: TaskDef
  serial: string
  /** the task arguments, already parsed */
  args: Record<string, unknown>
  /** aborted when the run is stopped, times out or the device goes away */
  signal: AbortSignal
  /** call once the script is actually executing on the device (leaves "preparing") */
  running(): void
  /** 0..100 */
  progress(percent: number): void
  log(level: TaskLogLevel, text: string): void
}

export interface TaskRunOutcome {
  ok: boolean
  result: string
}

/**
 * Executes a task's script on a device. This is the seam for the real script engine:
 * the scheduler, queue, timeouts and bookkeeping around it do not care how a script runs.
 */
export interface TaskRunner {
  readonly info: TaskRunnerInfo
  run(ctx: TaskRunContext): Promise<TaskRunOutcome>
  /** Resolves once every run started so far has ended, including the stop and cleanup on the device. */
  settle?(): Promise<void>
}

/** Used until a script engine is wired in: starting a task is refused with a clear message. */
export class UnavailableRunner implements TaskRunner {
  /** read when asked, so the message follows the language */
  get info(): TaskRunnerInfo {
    return { available: false, simulated: false, message: tr('runner.unavailable') }
  }

  run(): Promise<TaskRunOutcome> {
    return Promise.reject(new Error(this.info.message))
  }
}

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(signal.reason)
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    const onAbort = (): void => {
      clearTimeout(timer)
      reject(signal.reason)
    }
    signal.addEventListener('abort', onAbort, { once: true })
  })
}

export interface MockRunnerOptions {
  /** 0..1 chance that a run fails */
  failureRate?: number
  /** multiplies every delay, 0.01 makes tests fast */
  speed?: number
  random?: () => number
}

/** Demo runner for `SCRCTL_MOCK=1`: shows progress and logs, nothing runs on a device. */
export class MockRunner implements TaskRunner {
  get info(): TaskRunnerInfo {
    return { available: true, simulated: true, message: tr('runner.simulated') }
  }
  private readonly failureRate: number
  private readonly speed: number
  private readonly random: () => number

  constructor(options: MockRunnerOptions = {}) {
    this.failureRate = options.failureRate ?? 0.1
    this.speed = options.speed ?? 1
    this.random = options.random ?? Math.random
  }

  async run(ctx: TaskRunContext): Promise<TaskRunOutcome> {
    const wait = (min: number, max: number): Promise<void> =>
      sleep((min + this.random() * (max - min)) * this.speed, ctx.signal)
    const total = 30

    ctx.log('sys', tr('runner.pushing'))
    await wait(300, 900)
    ctx.log('sys', tr('runner.starting', { path: `${ctx.task.project}/${ctx.task.entry}` }))
    ctx.running()
    ctx.log('i', tr('runner.scriptStarted', { args: JSON.stringify(ctx.args) }))

    const failAt = this.random() < this.failureRate ? Math.floor(this.random() * (total - 5)) + 3 : -1
    for (let step = 1; step <= total; step++) {
      await wait(500, 1400)
      if (step === failAt) {
        ctx.log('e', tr('runner.controlMissingLog'))
        return { ok: false, result: tr('runner.scriptThrew') }
      }
      if (step % 5 === 0) ctx.log('i', tr('runner.processed', { step, total }))
      else if (this.random() < 0.08) ctx.log('w', tr('runner.retryWait'))
      ctx.progress(Math.round((step / total) * 100))
    }
    ctx.log('i', tr('runner.scriptEnded', { total }))
    return { ok: true, result: tr('runner.completed', { total }) }
  }
}
