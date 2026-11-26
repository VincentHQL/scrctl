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
}

/** Used until a script engine is wired in: starting a task is refused with a clear message. */
export class UnavailableRunner implements TaskRunner {
  readonly info: TaskRunnerInfo = {
    available: false,
    simulated: false,
    message: '脚本引擎尚未接入,暂时无法在设备上运行脚本。任务可以先创建和保存。'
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
  readonly info: TaskRunnerInfo = {
    available: true,
    simulated: true,
    message: '演示模式:运行是模拟的,不会在设备上执行脚本。'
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

    ctx.log('sys', '推送运行器与脚本')
    await wait(300, 900)
    ctx.log('sys', `启动 ${ctx.task.project}/${ctx.task.entry}`)
    ctx.running()
    ctx.log('i', `脚本启动,参数 ${JSON.stringify(ctx.args)}`)

    const failAt = this.random() < this.failureRate ? Math.floor(this.random() * (total - 5)) + 3 : -1
    for (let step = 1; step <= total; step++) {
      await wait(500, 1400)
      if (step === failAt) {
        ctx.log('e', '找不到目标控件,脚本抛出异常')
        return { ok: false, result: '脚本抛出异常:找不到目标控件' }
      }
      if (step % 5 === 0) ctx.log('i', `已处理 ${step}/${total}`)
      else if (this.random() < 0.08) ctx.log('w', '控件未找到,等待 1.5s 后重试')
      ctx.progress(Math.round((step / total) * 100))
    }
    ctx.log('i', `脚本结束:已完成 ${total}/${total}`)
    return { ok: true, result: `已完成 ${total}/${total}` }
  }
}
