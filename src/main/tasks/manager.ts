import { randomBytes } from 'node:crypto'
import { EventEmitter } from 'node:events'
import { tr } from '../../shared/i18n.ts'
import { isDue, nextRunAt } from '../../shared/schedule.ts'
import {
  isTaskRunActive,
  MAX_CONCURRENT_TASK_RUNS,
  MAX_TASK_CHAIN_DEPTH,
  type TaskDef,
  type TaskGroupInfo,
  type TaskHistoryEntry,
  type TaskInput,
  type TaskLogEvent,
  type TaskLogLevel,
  type TaskLogLine,
  type TaskRunState,
  type TaskRunView,
  type TaskSchedule,
  type TaskSnapshot,
  type TaskStartResult,
  type TaskTarget,
  type TaskTrigger
} from '../../shared/types.ts'
import { TaskQueue } from '../queue.ts'
import { DeviceRuns } from './deviceRuns.ts'
import type { TaskRunContext, TaskRunner, TaskRunOutcome } from './runner.ts'
import { emptyTaskState, loadTaskState, saveTaskState } from './store.ts'
import {
  argsForDevice,
  cleanDeviceArgs,
  cleanNextTaskId,
  parseArgs,
  validateNextTaskId,
  validateTaskInput
} from './validate.ts'

export const MAX_LOG_LINES = 2000
export const MAX_HISTORY_PER_TASK = 50
const SCHEDULE_CHECK_MS = 30_000
const OFFLINE_CHECK_MS = 10_000
const EMIT_DELAY_MS = 150

export interface TaskManagerDeps {
  /** state file; null keeps everything in memory (demo mode, tests) */
  file: string | null
  runner: TaskRunner
  /** serials of the devices that are online now; null when that cannot be told */
  listOnline(): Promise<string[] | null>
  scriptExists(project: string, entry: string): Promise<boolean>
  now?(): Date
  maxConcurrent?: number
  /** shared with the script editor, so a test and a task cannot both take one device */
  devices?: DeviceRuns
  /**
   * true when the device list is not known yet at startup: the scheduler then keeps its triggers
   * until `markDevicesLoaded()`, instead of treating every device as offline and using them up
   */
  waitForDevices?: boolean
}

type AbortReason = 'stop' | 'timeout' | 'offline'

class RunAborted extends Error {
  readonly reason: AbortReason
  constructor(reason: AbortReason) {
    super(reason)
    this.reason = reason
  }
}

interface RunRecord extends TaskRunView {
  logs: TaskLogLine[]
  controller: AbortController
  timer: NodeJS.Timeout | null
  /** 0 for a normal start; each chained hop increments */
  chainDepth: number
}

interface PendingChain {
  serials: Set<string>
  depth: number
}

interface Batch {
  id: string
  taskId: string
  trigger: TaskTrigger
  startedAt: Date
  remaining: number
  succeeded: number
  failed: number
  stopped: number
}

function key(taskId: string, serial: string): string {
  return `${taskId}\n${serial}`
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function newId(prefix: string): string {
  return `${prefix}-${randomBytes(5).toString('hex')}`
}

function parseDate(value: string | undefined): Date | null {
  if (!value) return null
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? null : date
}

function cleanSchedule(schedule: TaskSchedule): TaskSchedule {
  switch (schedule.kind) {
    case 'once':
      return { kind: 'once', enabled: Boolean(schedule.enabled), at: schedule.at }
    case 'interval':
      return { kind: 'interval', enabled: Boolean(schedule.enabled), everyMinutes: schedule.everyMinutes }
    case 'daily':
      return { kind: 'daily', enabled: Boolean(schedule.enabled), time: schedule.time }
    default:
      return { kind: 'manual', enabled: false }
  }
}

function cleanTarget(target: TaskTarget): TaskTarget {
  return target.kind === 'group'
    ? { kind: 'group', groupId: target.groupId }
    : { kind: 'devices', serials: [...new Set(target.serials)] }
}

function sameSchedule(a: TaskSchedule, b: TaskSchedule): boolean {
  return JSON.stringify(a) === JSON.stringify(b)
}

function timeoutText(seconds: number): string {
  return seconds >= 60 && seconds % 60 === 0
    ? tr('taskMgr.timeoutMinutes', { n: seconds / 60 })
    : tr('taskMgr.timeoutSeconds', { n: seconds })
}

const stateText = (state: TaskRunState): string => tr(`tasks.runState.${state}`)

/**
 * Owns the tasks, their schedules and every run. Lives in the main process so that all windows
 * see the same state; windows only mirror `snapshot()` and send commands.
 */
export class TaskManager extends EventEmitter {
  private readonly deps: TaskManagerDeps
  private readonly queue: TaskQueue
  private tasks: TaskDef[]
  private history: TaskHistoryEntry[]
  private groups: Record<string, TaskGroupInfo>
  private readonly runs = new Map<string, RunRecord>()
  private readonly batches = new Map<string, Batch>()
  /** nextTaskId → devices waiting to start that task in the same microtask flush */
  private readonly pendingChain = new Map<string, PendingChain>()
  private chainFlushScheduled = false
  private autostart: string[] = []
  private scheduleTimer: NodeJS.Timeout | null = null
  private offlineTimer: NodeJS.Timeout | null = null
  private emitTimer: NodeJS.Timeout | null = null
  private started = false
  /** true after shutdown(); chain starts are refused */
  private closed = false
  private readonly devices: DeviceRuns
  private devicesLoaded: boolean

  constructor(deps: TaskManagerDeps) {
    super()
    this.deps = deps
    this.devicesLoaded = !deps.waitForDevices
    this.devices = deps.devices ?? new DeviceRuns()
    this.queue = new TaskQueue(deps.maxConcurrent ?? MAX_CONCURRENT_TASK_RUNS)
    const state = deps.file ? loadTaskState(deps.file) : emptyTaskState()
    this.tasks = state.tasks
    this.history = state.history
    this.groups = state.groups
  }

  private now(): Date {
    return this.deps.now ? this.deps.now() : new Date()
  }

  /* ---------- lifecycle ---------- */

  start(): void {
    if (this.started) return
    this.started = true
    this.scheduleTimer = setInterval(() => void this.checkSchedules(), SCHEDULE_CHECK_MS)
    this.offlineTimer = setInterval(() => void this.checkOffline(), OFFLINE_CHECK_MS)
    this.scheduleTimer.unref()
    this.offlineTimer.unref()
    setTimeout(() => void this.checkSchedules(), 0).unref()
  }

  /** Stops the timers and every run that is still going. */
  shutdown(): void {
    this.started = false
    this.closed = true
    this.pendingChain.clear()
    this.chainFlushScheduled = false
    if (this.scheduleTimer) clearInterval(this.scheduleTimer)
    if (this.offlineTimer) clearInterval(this.offlineTimer)
    if (this.emitTimer) clearTimeout(this.emitTimer)
    this.scheduleTimer = this.offlineTimer = this.emitTimer = null
    for (const run of this.runs.values()) if (isTaskRunActive(run.state)) this.abortRun(run, 'stop')
  }

  /* ---------- state ---------- */

  snapshot(): TaskSnapshot {
    const now = this.now()
    return {
      tasks: this.tasks.map((task) => ({
        ...task,
        nextRunAt: nextRunAt(task.schedule, parseDate(task.lastScheduled), now)?.toISOString() ?? null
      })),
      runs: [...this.runs.values()].map(
        ({ logs: _logs, controller: _controller, timer: _timer, chainDepth: _chainDepth, ...view }) => ({ ...view })
      ),
      history: this.history,
      groups: this.groups,
      runner: this.deps.runner.info,
      maxConcurrent: this.queue.concurrency
    }
  }

  /** Changes how many runs go at the same time; takes effect at once, without a restart. */
  setMaxConcurrent(maxConcurrent: number): void {
    this.queue.setConcurrency(maxConcurrent)
    this.emitChanged()
  }

  /** All log lines of a task, oldest first, tagged with their device. */
  logs(taskId: string): { serial: string; line: TaskLogLine }[] {
    const rows: { serial: string; line: TaskLogLine }[] = []
    for (const run of this.runs.values()) {
      if (run.taskId === taskId) for (const line of run.logs) rows.push({ serial: run.serial, line })
    }
    return rows.sort((a, b) => a.line.time.localeCompare(b.line.time))
  }

  /** Plain text of a task's log (one device or all), for exporting. */
  logText(taskId: string, serial?: string): string {
    return this.logs(taskId)
      .filter((row) => !serial || row.serial === serial)
      .map(({ serial: s, line }) => {
        const level = line.level === 'sys' ? '--' : line.level.toUpperCase()
        const time = new Date(line.time)
        const hms = [time.getHours(), time.getMinutes(), time.getSeconds()].map((n) => String(n).padStart(2, '0')).join(':')
        return `${hms} [${s}] ${level} ${line.text}`
      })
      .join('\n')
  }

  /** Tells the windows to fetch a fresh snapshot, e.g. because texts derived from the language changed. */
  refresh(): void {
    this.emitChanged()
  }

  private emitChanged(): void {
    if (this.emitTimer) return
    this.emitTimer = setTimeout(() => {
      this.emitTimer = null
      this.emit('changed')
    }, EMIT_DELAY_MS)
    this.emitTimer.unref()
  }

  private persist(): void {
    if (this.deps.file) {
      saveTaskState(this.deps.file, { version: 1, tasks: this.tasks, history: this.history, groups: this.groups })
    }
  }

  private requireTask(id: string): TaskDef {
    const task = this.tasks.find((t) => t.id === id)
    if (!task) throw new Error(tr('taskMgr.notFound'))
    return task
  }

  /* ---------- task definitions ---------- */

  save(input: TaskInput): TaskDef {
    const error = validateTaskInput(input)
    if (error) throw new Error(error)
    const existing = input.id ? this.requireTask(input.id) : undefined
    const nextError = validateNextTaskId(input.nextTaskId, existing?.id, this.tasks)
    if (nextError) throw new Error(nextError)
    const fields = {
      name: input.name.trim(),
      project: input.project,
      entry: input.entry,
      args: input.args.trim() === '' ? '{}' : input.args.trim(),
      deviceArgs: cleanDeviceArgs(input.deviceArgs),
      target: cleanTarget(input.target),
      schedule: cleanSchedule(input.schedule),
      timeoutSeconds: input.timeoutSeconds,
      retries: input.retries,
      // omit on update keeps the previous link; empty string clears it
      nextTaskId:
        input.nextTaskId !== undefined ? cleanNextTaskId(input.nextTaskId) : (existing?.nextTaskId ?? '')
    }
    let task: TaskDef
    if (existing) {
      // a changed schedule starts over, e.g. an interval task runs right after it is enabled
      if (!sameSchedule(existing.schedule, fields.schedule)) delete existing.lastScheduled
      task = Object.assign(existing, fields)
    } else {
      task = { id: newId('t'), createdAt: this.now().toISOString(), ...fields }
      this.tasks.push(task)
    }
    this.afterTasksChanged()
    return { ...task }
  }

  duplicate(id: string): TaskDef {
    const source = this.requireTask(id)
    const copy: TaskDef = {
      ...structuredClone(source),
      id: newId('t'),
      name: tr('taskMgr.copyName', { name: source.name }),
      createdAt: this.now().toISOString(),
      schedule: { ...cleanSchedule(source.schedule), enabled: false }
    }
    delete copy.lastScheduled
    this.tasks.splice(this.tasks.indexOf(source) + 1, 0, copy)
    this.afterTasksChanged()
    return { ...copy }
  }

  setScheduleEnabled(id: string, enabled: boolean): void {
    const task = this.requireTask(id)
    if (task.schedule.kind === 'manual') throw new Error(tr('taskMgr.manualNoSchedule'))
    if (task.schedule.enabled === enabled) return
    task.schedule = { ...task.schedule, enabled }
    if (enabled) delete task.lastScheduled
    this.afterTasksChanged()
  }

  remove(id: string): void {
    this.requireTask(id)
    for (const run of this.runs.values()) {
      if (run.taskId !== id) continue
      if (isTaskRunActive(run.state)) this.abortRun(run, 'stop')
      this.runs.delete(key(run.taskId, run.serial))
    }
    for (const [batchId, batch] of this.batches) if (batch.taskId === id) this.batches.delete(batchId)
    this.tasks = this.tasks.filter((t) => t.id !== id)
    for (const task of this.tasks) if (task.nextTaskId === id) task.nextTaskId = ''
    this.pendingChain.delete(id)
    this.history = this.history.filter((h) => h.taskId !== id)
    this.afterTasksChanged()
  }

  private afterTasksChanged(): void {
    this.persist()
    this.emitChanged()
    if (this.started) setTimeout(() => void this.checkSchedules(), 0).unref()
  }

  /* ---------- device groups ---------- */

  /**
   * A device came back under a new serial (wireless debugging changed its port). Its tasks follow it:
   * the target and the per-device overrides move to the new serial. An override the new serial already
   * has is kept.
   */
  renameDevice(from: string, to: string): void {
    if (!from || !to || from === to) return
    let changed = false
    for (const task of this.tasks) {
      if (task.target.kind === 'devices' && task.target.serials.includes(from)) {
        task.target = { kind: 'devices', serials: [...new Set(task.target.serials.map((s) => (s === from ? to : s)))] }
        changed = true
      }
      if (Object.prototype.hasOwnProperty.call(task.deviceArgs, from)) {
        const { [from]: moved, ...rest } = task.deviceArgs
        task.deviceArgs = { ...rest, [to]: Object.prototype.hasOwnProperty.call(rest, to) ? rest[to] : moved }
        changed = true
      }
    }
    if (!changed) return
    this.persist()
    this.emitChanged()
  }

  /**
   * A remembered device was deleted from the list. Strip it from every task's device target and
   * per-device overrides; group targets follow via syncGroups.
   */
  removeDevice(serial: string): void {
    if (!serial) return
    let changed = false
    for (const task of this.tasks) {
      if (task.target.kind === 'devices' && task.target.serials.includes(serial)) {
        task.target = { kind: 'devices', serials: task.target.serials.filter((s) => s !== serial) }
        changed = true
      }
      if (Object.prototype.hasOwnProperty.call(task.deviceArgs, serial)) {
        const { [serial]: _removed, ...rest } = task.deviceArgs
        task.deviceArgs = rest
        changed = true
      }
    }
    if (!changed) return
    this.persist()
    this.emitChanged()
  }

  /** A window reports the device groups; scheduled runs resolve group targets with them. */
  syncGroups(groups: Record<string, TaskGroupInfo>): void {
    const clean: Record<string, TaskGroupInfo> = {}
    for (const [id, info] of Object.entries(groups ?? {})) {
      if (!info || typeof info.name !== 'string' || !Array.isArray(info.serials)) continue
      clean[id] = { name: info.name, serials: info.serials.filter((s) => typeof s === 'string') }
    }
    if (JSON.stringify(clean) === JSON.stringify(this.groups)) return
    this.groups = clean
    this.persist()
    this.emitChanged()
    this.startPendingAutostart()
  }

  targetsOf(task: TaskDef): string[] {
    return task.target.kind === 'group' ? [...(this.groups[task.target.groupId]?.serials ?? [])] : [...task.target.serials]
  }

  /** Demo mode: starts these tasks (by name) as soon as their group has devices. */
  autostartWhenReady(names: string[]): void {
    this.autostart = names
    this.startPendingAutostart()
  }

  private startPendingAutostart(): void {
    if (!this.autostart.length) return
    const rest: string[] = []
    for (const name of this.autostart) {
      const task = this.tasks.find((t) => t.name === name)
      if (!task) continue
      if (this.targetsOf(task).length) void this.run(task.id).catch(() => {})
      else rest.push(name)
    }
    this.autostart = rest
  }

  /* ---------- running ---------- */

  isActive(taskId: string, serial: string): boolean {
    const run = this.runs.get(key(taskId, serial))
    return Boolean(run && isTaskRunActive(run.state))
  }

  /**
   * Starts a task on `serials` (default: its targets). Devices that already run it are skipped.
   * Rejects when nothing could be started.
   */
  async run(
    taskId: string,
    options: { serials?: string[]; trigger?: TaskTrigger; chainDepth?: number } = {}
  ): Promise<TaskStartResult> {
    const task = this.requireTask(taskId)
    const info = this.deps.runner.info
    if (!info.available) throw new Error(info.message)
    if (!(await this.deps.scriptExists(task.project, task.entry))) {
      throw new Error(tr('taskMgr.scriptMissing', { path: `${task.project}/${task.entry}` }))
    }
    const serials = [...new Set(options.serials ?? this.targetsOf(task))]
    if (!serials.length) throw new Error(tr('taskMgr.noRunnableDevices'))

    const trigger = options.trigger ?? 'manual'
    const chainDepth = options.chainDepth ?? 0
    const batchId = newId('b')
    const result: TaskStartResult = { started: [], skipped: [] }
    const created: RunRecord[] = []
    for (const serial of serials) {
      if (this.isActive(taskId, serial)) {
        result.skipped.push({ serial, reason: tr('taskMgr.alreadyRunning') })
        continue
      }
      if (!this.devices.claim(serial)) {
        result.skipped.push({ serial, reason: tr('taskMgr.deviceBusy') })
        continue
      }
      created.push(this.createRun(task, serial, trigger, batchId, chainDepth))
      result.started.push(serial)
    }
    if (!created.length) {
      const reason = result.skipped[0]?.reason
      throw new Error(result.skipped.every((item) => item.reason === reason) && reason ? reason : tr('taskMgr.allAlreadyRunning'))
    }

    const batch: Batch = {
      id: batchId,
      taskId,
      trigger,
      startedAt: this.now(),
      remaining: created.length,
      succeeded: 0,
      failed: 0,
      stopped: 0
    }
    this.batches.set(batch.id, batch)
    this.emitChanged()
    for (const run of created) void this.queue.add(() => this.execute(run, task))
    return result
  }

  private createRun(
    task: TaskDef,
    serial: string,
    trigger: TaskTrigger,
    batchId: string,
    chainDepth: number
  ): RunRecord {
    const record: RunRecord = {
      taskId: task.id,
      serial,
      batchId,
      trigger,
      state: 'pending',
      progress: 0,
      attempt: 1,
      startedAt: null,
      finishedAt: null,
      result: '',
      logs: [],
      controller: new AbortController(),
      timer: null,
      chainDepth
    }
    this.runs.set(key(task.id, serial), record)
    return record
  }

  stop(taskId: string, serials?: string[]): void {
    this.requireTask(taskId)
    for (const run of this.runs.values()) {
      if (run.taskId !== taskId || !isTaskRunActive(run.state)) continue
      if (!serials || serials.includes(run.serial)) this.abortRun(run, 'stop')
    }
  }

  stopAll(): void {
    for (const run of this.runs.values()) if (isTaskRunActive(run.state)) this.abortRun(run, 'stop')
  }

  /** Starts the task again on the devices where its latest run failed. */
  async retryFailed(taskId: string): Promise<TaskStartResult> {
    const serials = [...this.runs.values()].filter((r) => r.taskId === taskId && r.state === 'failed').map((r) => r.serial)
    if (!serials.length) throw new Error(tr('taskMgr.noFailedDevices'))
    return this.run(taskId, { serials, trigger: 'retry' })
  }

  clearFinished(taskId: string): void {
    for (const [k, run] of this.runs) {
      if (run.taskId === taskId && !isTaskRunActive(run.state)) this.runs.delete(k)
    }
    this.emitChanged()
  }

  private async execute(run: RunRecord, task: TaskDef): Promise<void> {
    const { signal } = run.controller
    // stopped while it was still waiting for a free slot
    if (signal.aborted || !isTaskRunActive(run.state)) return

    const aborted = new Promise<never>((_, reject) => {
      signal.addEventListener('abort', () => reject(new RunAborted(signal.reason as AbortReason)), { once: true })
    })
    aborted.catch(() => {})

    run.startedAt = this.now().toISOString()
    this.setState(run, 'preparing')
    if (task.timeoutSeconds > 0) {
      run.timer = setTimeout(() => this.abortRun(run, 'timeout', task), task.timeoutSeconds * 1000)
      run.timer.unref()
    }

    // the task arguments are the same for every device; the device's own overrides are applied per run
    const taskArgs = parseArgs(task.args) ?? {}
    const args = argsForDevice(taskArgs, task.deviceArgs[run.serial], run.serial)
    const attempts = task.retries + 1
    for (let attempt = 1; attempt <= attempts; attempt++) {
      run.attempt = attempt
      run.progress = 0
      if (attempt > 1) {
        this.log(run, 'sys', tr('taskMgr.retryN', { n: attempt - 1 }))
        this.setState(run, 'preparing')
      }
      const ctx: TaskRunContext = {
        task,
        serial: run.serial,
        args,
        signal,
        running: () => this.setState(run, 'running'),
        progress: (percent) => {
          if (!isTaskRunActive(run.state)) return
          run.progress = Math.max(0, Math.min(100, Math.round(percent)))
          this.emitChanged()
        },
        log: (level, text) => this.log(run, level, text)
      }
      let outcome: TaskRunOutcome
      try {
        outcome = await Promise.race([this.deps.runner.run(ctx), aborted])
      } catch (error) {
        if (error instanceof RunAborted || signal.aborted) return // already finished by abortRun
        outcome = { ok: false, result: messageOf(error) }
      }
      if (!isTaskRunActive(run.state)) return
      if (outcome.ok) return this.finish(run, 'succeeded', outcome.result)
      if (attempt === attempts) return this.finish(run, 'failed', outcome.result)
      this.log(run, 'w', tr('taskMgr.runFailed', { result: outcome.result }))
    }
  }

  /** Ends a run from outside (stop, timeout, device offline) and tells its runner to clean up. */
  private abortRun(run: RunRecord, reason: AbortReason, task?: TaskDef): void {
    if (!isTaskRunActive(run.state)) return
    const wasPending = run.state === 'pending'
    if (!run.controller.signal.aborted) run.controller.abort(reason)
    if (reason === 'stop') this.finish(run, 'stopped', wasPending ? tr('taskMgr.cancelledQueue') : tr('taskMgr.stoppedManually'))
    else if (reason === 'timeout') {
      const seconds = task?.timeoutSeconds ?? this.tasks.find((t) => t.id === run.taskId)?.timeoutSeconds ?? 0
      this.finish(run, 'failed', tr('taskMgr.timeout', { time: timeoutText(seconds) }))
    } else this.finish(run, 'failed', tr('taskMgr.deviceOffline'))
  }

  private setState(run: RunRecord, state: TaskRunState): void {
    if (!isTaskRunActive(run.state) || run.state === state) return
    run.state = state
    this.emitChanged()
  }

  private log(run: RunRecord, level: TaskLogLevel, text: string): void {
    const line: TaskLogLine = { time: this.now().toISOString(), level, text }
    run.logs.push(line)
    if (run.logs.length > MAX_LOG_LINES) run.logs.splice(0, run.logs.length - MAX_LOG_LINES)
    const event: TaskLogEvent = { taskId: run.taskId, serial: run.serial, line }
    this.emit('log', event)
  }

  private finish(run: RunRecord, state: 'succeeded' | 'failed' | 'stopped', result: string): void {
    if (!isTaskRunActive(run.state)) return
    this.devices.release(run.serial)
    if (run.timer) clearTimeout(run.timer)
    run.timer = null
    run.state = state
    run.result = result
    run.finishedAt = this.now().toISOString()
    if (state === 'succeeded') run.progress = 100
    this.log(run, 'sys', result ? tr('taskMgr.stateLine', { state: stateText(state), result }) : stateText(state))

    const batch = this.batches.get(run.batchId)
    if (batch) {
      batch[state === 'succeeded' ? 'succeeded' : state === 'failed' ? 'failed' : 'stopped']++
      if (--batch.remaining === 0) {
        this.batches.delete(batch.id)
        this.addHistory({
          id: batch.id,
          taskId: batch.taskId,
          trigger: batch.trigger,
          startedAt: batch.startedAt.toISOString(),
          finishedAt: run.finishedAt,
          total: batch.succeeded + batch.failed + batch.stopped,
          succeeded: batch.succeeded,
          failed: batch.failed,
          stopped: batch.stopped
        })
      }
    }
    this.emitChanged()
    if (state === 'succeeded') this.maybeEnqueueChain(run)
  }

  /** Queues the next task for this device after a success; same-tick starts are merged. */
  private maybeEnqueueChain(run: RunRecord): void {
    if (this.closed) return
    const task = this.tasks.find((t) => t.id === run.taskId)
    const nextId = task?.nextTaskId
    if (!nextId) return
    const next = this.tasks.find((t) => t.id === nextId)
    if (!next) return
    const nextDepth = run.chainDepth + 1
    if (nextDepth > MAX_TASK_CHAIN_DEPTH) {
      this.log(run, 'w', tr('taskMgr.chainDepthLimit', { max: MAX_TASK_CHAIN_DEPTH }))
      return
    }
    this.log(run, 'sys', tr('taskMgr.chainNext', { name: next.name }))
    const pending = this.pendingChain.get(nextId)
    if (pending) {
      pending.serials.add(run.serial)
      pending.depth = Math.max(pending.depth, nextDepth)
    } else {
      this.pendingChain.set(nextId, { serials: new Set([run.serial]), depth: nextDepth })
    }
    if (this.chainFlushScheduled) return
    this.chainFlushScheduled = true
    void Promise.resolve().then(() => void this.flushChain())
  }

  private async flushChain(): Promise<void> {
    this.chainFlushScheduled = false
    const queued = [...this.pendingChain.entries()]
    this.pendingChain.clear()
    for (const [taskId, { serials, depth }] of queued) {
      if (this.closed) return
      try {
        await this.run(taskId, { serials: [...serials], trigger: 'chain', chainDepth: depth })
      } catch (error) {
        console.error('task chain start failed', taskId, messageOf(error))
      }
    }
  }

  private addHistory(entry: TaskHistoryEntry): void {
    this.history.unshift(entry)
    const perTask = new Map<string, number>()
    this.history = this.history.filter((h) => {
      const n = (perTask.get(h.taskId) ?? 0) + 1
      perTask.set(h.taskId, n)
      return n <= MAX_HISTORY_PER_TASK
    })
    this.persist()
  }

  /* ---------- scheduler ---------- */

  /**
   * The device list is known now (or will never come, e.g. adb is down): due schedules can be
   * judged against it. Checks at once so tasks that were due while the app was closed start now.
   */
  markDevicesLoaded(): void {
    if (this.devicesLoaded) return
    this.devicesLoaded = true
    void this.checkSchedules()
  }

  /** Starts the tasks whose schedule is due. Runs every 30 seconds; exposed for tests. */
  async checkSchedules(now: Date = this.now()): Promise<void> {
    // until the device list is known, no trigger is used up: a run would find no device and be skipped
    if (!this.devicesLoaded) return
    const due: TaskDef[] = []
    for (const task of this.tasks) {
      if (!isDue(task.schedule, parseDate(task.lastScheduled), now)) continue
      task.lastScheduled = now.toISOString()
      if (task.schedule.kind === 'once') task.schedule = { ...task.schedule, enabled: false }
      due.push(task)
    }
    if (!due.length) return
    this.persist()
    this.emitChanged()
    for (const task of due) await this.runScheduled(task, now)
  }

  private async runScheduled(task: TaskDef, now: Date): Promise<void> {
    try {
      const online = await this.deps.listOnline()
      let serials = this.targetsOf(task)
      if (online) serials = serials.filter((s) => online.includes(s))
      if (!serials.length) return this.recordSkip(task, now, tr('taskMgr.noOnlineTargets'))
      await this.run(task.id, { serials, trigger: 'schedule' })
    } catch (error) {
      this.recordSkip(task, now, messageOf(error))
    }
  }

  private recordSkip(task: TaskDef, now: Date, note: string): void {
    const time = now.toISOString()
    this.addHistory({
      id: newId('b'),
      taskId: task.id,
      trigger: 'schedule',
      startedAt: time,
      finishedAt: time,
      total: 0,
      succeeded: 0,
      failed: 0,
      stopped: 0,
      note
    })
    this.emitChanged()
  }

  /** Runs on devices that went offline are failed instead of hanging until their timeout. */
  async checkOffline(): Promise<void> {
    const active = [...this.runs.values()].filter((r) => isTaskRunActive(r.state) && r.state !== 'pending')
    if (!active.length) return
    const online = await this.deps.listOnline()
    if (!online) return
    const set = new Set(online)
    for (const run of active) if (isTaskRunActive(run.state) && !set.has(run.serial)) this.abortRun(run, 'offline')
  }
}
