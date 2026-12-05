import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { TaskManager, type TaskManagerDeps } from '../src/main/tasks/manager.ts'
import { MockRunner, UnavailableRunner, type TaskRunContext, type TaskRunner, type TaskRunOutcome } from '../src/main/tasks/runner.ts'
import { argsForDevice, cleanDeviceArgs, parseArgs, validateDeviceArgs, validateTaskInput } from '../src/main/tasks/validate.ts'
import { MAX_TASK_CHAIN_DEPTH, type TaskInput, type TaskRunView } from '../src/shared/types.ts'

const tick = (): Promise<void> => new Promise((resolve) => setImmediate(resolve))

/** A runner whose runs finish when the test says so. */
class ControlledRunner implements TaskRunner {
  readonly info = { available: true, simulated: false, message: '' }
  readonly started: string[] = []
  readonly contexts = new Map<string, TaskRunContext>()
  private readonly pending = new Map<string, (outcome: TaskRunOutcome) => void>()
  private readonly queued: TaskRunOutcome[] = []

  /** outcomes handed to the next runs without waiting */
  autoFinish(...outcomes: TaskRunOutcome[]): void {
    this.queued.push(...outcomes)
  }

  run(ctx: TaskRunContext): Promise<TaskRunOutcome> {
    this.started.push(ctx.serial)
    this.contexts.set(ctx.serial, ctx)
    ctx.running()
    const next = this.queued.shift()
    if (next) return Promise.resolve(next)
    return new Promise((resolve) => this.pending.set(ctx.serial, resolve))
  }

  finish(serial: string, outcome: TaskRunOutcome = { ok: true, result: 'done' }): void {
    this.pending.get(serial)?.(outcome)
    this.pending.delete(serial)
  }
}

function input(overrides: Partial<TaskInput> = {}): TaskInput {
  return {
    name: '自动获客',
    project: 'SCR-DOUYIN-082',
    entry: 'src/main_flow.js',
    args: '{"count":3}',
    target: { kind: 'devices', serials: ['a', 'b', 'c'] },
    schedule: { kind: 'manual', enabled: false },
    timeoutSeconds: 0,
    retries: 0,
    ...overrides
  }
}

function make(overrides: Partial<TaskManagerDeps> = {}): { manager: TaskManager; runner: ControlledRunner } {
  const runner = new ControlledRunner()
  const manager = new TaskManager({
    file: null,
    runner,
    listOnline: async () => ['a', 'b', 'c', 'd'],
    scriptExists: async () => true,
    maxConcurrent: 2,
    ...overrides
  })
  return { manager, runner }
}

const runOf = (manager: TaskManager, serial: string): TaskRunView | undefined =>
  manager.snapshot().runs.find((r) => r.serial === serial)
const states = (manager: TaskManager): string[] => manager.snapshot().runs.map((r) => r.state)

test('validateTaskInput rejects bad input with a readable message', () => {
  assert.equal(validateTaskInput(input()), null)
  assert.match(validateTaskInput(input({ name: '  ' })) ?? '', /名称/)
  assert.match(validateTaskInput(input({ project: '../x' })) ?? '', /工程/)
  assert.match(validateTaskInput(input({ entry: '../evil.js' })) ?? '', /入口/)
  assert.match(validateTaskInput(input({ entry: '/etc/x.js' })) ?? '', /入口/)
  assert.match(validateTaskInput(input({ entry: 'a.txt' })) ?? '', /入口/)
  assert.match(validateTaskInput(input({ args: '[1]' })) ?? '', /JSON/)
  assert.match(validateTaskInput(input({ args: '{bad' })) ?? '', /JSON/)
  assert.match(validateTaskInput(input({ target: { kind: 'devices', serials: [] } })) ?? '', /设备/)
  assert.match(validateTaskInput(input({ target: { kind: 'group', groupId: '' } })) ?? '', /分组/)
  assert.match(validateTaskInput(input({ retries: 4 })) ?? '', /重试/)
  assert.match(validateTaskInput(input({ timeoutSeconds: -1 })) ?? '', /超时/)
  assert.ok(validateTaskInput(input({ schedule: { kind: 'daily', enabled: true, time: 'x' } })))
  assert.deepEqual(parseArgs(''), {})
  assert.equal(parseArgs('null'), null)
})

test('save creates and updates tasks, and refuses invalid ones', () => {
  const { manager } = make()
  assert.throws(() => manager.save(input({ name: '' })), /名称/)
  const created = manager.save(input({ name: '  任务一  ', args: '' }))
  assert.equal(created.name, '任务一')
  assert.equal(created.args, '{}')
  assert.match(created.id, /^t-/)

  manager.save({ ...input({ name: '任务一改' }), id: created.id })
  const tasks = manager.snapshot().tasks
  assert.equal(tasks.length, 1)
  assert.equal(tasks[0].name, '任务一改')
  assert.throws(() => manager.save({ ...input(), id: 'missing' }), /不存在/)
})

test('changing the schedule resets its last start, other edits keep it', async () => {
  const { manager } = make()
  const task = manager.save(input({ schedule: { kind: 'interval', enabled: true, everyMinutes: 60 } }))
  await manager.checkSchedules(new Date(2026, 10, 26, 20, 0))
  assert.ok(manager.snapshot().tasks[0].lastScheduled)

  manager.save({ ...input({ name: '改名', schedule: { kind: 'interval', enabled: true, everyMinutes: 60 } }), id: task.id })
  assert.ok(manager.snapshot().tasks[0].lastScheduled, 'same schedule keeps lastScheduled')

  manager.save({ ...input({ schedule: { kind: 'interval', enabled: true, everyMinutes: 30 } }), id: task.id })
  assert.equal(manager.snapshot().tasks[0].lastScheduled, undefined)
})

test('runs beyond the concurrency limit wait as pending and start when a slot frees up', async () => {
  const { manager, runner } = make()
  const task = manager.save(input())
  const result = await manager.run(task.id)
  await tick()

  assert.deepEqual(result.started, ['a', 'b', 'c'])
  assert.deepEqual(states(manager), ['running', 'running', 'pending'])
  assert.deepEqual(runner.started, ['a', 'b'])

  runner.finish('a')
  await tick()
  assert.equal(runOf(manager, 'a')?.state, 'succeeded')
  assert.equal(runOf(manager, 'a')?.progress, 100)
  assert.equal(runOf(manager, 'c')?.state, 'running')

  runner.finish('b', { ok: false, result: '脚本抛出异常' })
  runner.finish('c')
  await tick()
  assert.deepEqual(states(manager), ['succeeded', 'failed', 'succeeded'])
  assert.equal(runOf(manager, 'b')?.result, '脚本抛出异常')
})

test('a finished batch is recorded in the history with its counts', async () => {
  const { manager, runner } = make({ maxConcurrent: 8 })
  const task = manager.save(input())
  await manager.run(task.id)
  await tick()
  runner.finish('a')
  runner.finish('b', { ok: false, result: 'x' })
  assert.equal(manager.snapshot().history.length, 0, 'not finished yet')
  manager.stop(task.id, ['c'])
  await tick()

  const [entry] = manager.snapshot().history
  assert.equal(entry.taskId, task.id)
  assert.equal(entry.trigger, 'manual')
  assert.deepEqual([entry.total, entry.succeeded, entry.failed, entry.stopped], [3, 1, 1, 1])
})

test('a second task on a device that already has an engine is skipped, and the device frees when it ends', async () => {
  const { manager, runner } = make({ maxConcurrent: 8 })
  const first = manager.save(input({ name: '甲' }))
  const second = manager.save(input({ name: '乙' }))
  await manager.run(first.id, { serials: ['a'] })
  const blocked = await manager.run(second.id, { serials: ['a', 'b'] })
  assert.deepEqual(blocked.started, ['b'])
  assert.equal(blocked.skipped[0]?.serial, 'a')
  assert.match(blocked.skipped[0]?.reason ?? '', /已有脚本/)
  assert.equal(runner.started.filter((serial) => serial === 'a').length, 1)

  runner.finish('a')
  await tick()
  const after = await manager.run(second.id, { serials: ['a'] })
  assert.deepEqual(after.started, ['a'])
})

test('devices that already run the task are skipped; running it again with all busy is an error', async () => {
  const { manager } = make({ maxConcurrent: 8 })
  const task = manager.save(input())
  await manager.run(task.id, { serials: ['a'] })
  const again = await manager.run(task.id, { serials: ['a', 'b'] })
  assert.deepEqual(again.started, ['b'])
  assert.deepEqual(again.skipped, [{ serial: 'a', reason: '已在运行该任务' }])
  await assert.rejects(manager.run(task.id, { serials: ['a', 'b'] }), /已在运行/)
  await assert.rejects(manager.run(task.id, { serials: [] }), /没有可运行的设备/)
})

test('stopping a pending run cancels it before it ever reaches the runner', async () => {
  const { manager, runner } = make()
  const task = manager.save(input())
  await manager.run(task.id)
  await tick()
  manager.stop(task.id, ['c'])
  assert.equal(runOf(manager, 'c')?.state, 'stopped')
  assert.equal(runOf(manager, 'c')?.result, '已取消排队')

  runner.finish('a')
  runner.finish('b')
  await tick()
  assert.deepEqual(runner.started, ['a', 'b'])
})

test('stopping a running run aborts the runner and marks it stopped', async () => {
  const { manager, runner } = make()
  const task = manager.save(input())
  await manager.run(task.id, { serials: ['a'] })
  await tick()
  manager.stop(task.id)
  assert.equal(runOf(manager, 'a')?.state, 'stopped')
  assert.equal(runOf(manager, 'a')?.result, '手动停止')
  assert.equal(runner.contexts.get('a')?.signal.aborted, true)
  // the runner finishing late changes nothing
  runner.finish('a')
  await tick()
  assert.equal(runOf(manager, 'a')?.state, 'stopped')
})

test('a run that exceeds its timeout fails', async () => {
  const { manager, runner } = make()
  const task = manager.save(input({ timeoutSeconds: 1 }))
  await manager.run(task.id, { serials: ['a'] })
  await new Promise((resolve) => setTimeout(resolve, 1150))
  assert.equal(runOf(manager, 'a')?.state, 'failed')
  assert.equal(runOf(manager, 'a')?.result, '超时 1 秒')
  assert.equal(runner.contexts.get('a')?.signal.aborted, true)
})

test('failed runs are retried up to the configured number of times', async () => {
  const { manager, runner } = make({ maxConcurrent: 8 })
  const task = manager.save(input({ retries: 2 }))
  runner.autoFinish({ ok: false, result: '第一次失败' }, { ok: false, result: '第二次失败' }, { ok: true, result: '好了' })
  await manager.run(task.id, { serials: ['a'] })
  await tick()
  const run = runOf(manager, 'a')
  assert.equal(run?.state, 'succeeded')
  assert.equal(run?.attempt, 3)
  assert.equal(runner.started.length, 3)
  assert.equal(manager.logs(task.id).filter((r) => r.line.text.startsWith('第 ')).length, 2)
})

test('a run that keeps failing ends as failed with the last result', async () => {
  const { manager, runner } = make({ maxConcurrent: 8 })
  const task = manager.save(input({ retries: 1 }))
  runner.autoFinish({ ok: false, result: 'a' }, { ok: false, result: 'b' })
  await manager.run(task.id, { serials: ['a'] })
  await tick()
  assert.equal(runOf(manager, 'a')?.state, 'failed')
  assert.equal(runOf(manager, 'a')?.result, 'b')
})

test('a runner that throws fails the run instead of crashing', async () => {
  const runner: TaskRunner = {
    info: { available: true, simulated: false, message: '' },
    run: () => Promise.reject(new Error('adb exploded'))
  }
  const { manager } = make({ runner })
  const task = manager.save(input())
  await manager.run(task.id, { serials: ['a'] })
  await tick()
  assert.equal(runOf(manager, 'a')?.state, 'failed')
  assert.equal(runOf(manager, 'a')?.result, 'adb exploded')
})

test('runs on devices that went offline are failed', async () => {
  let online = ['a', 'b']
  const { manager, runner } = make({ maxConcurrent: 8, listOnline: async () => online })
  const task = manager.save(input())
  await manager.run(task.id, { serials: ['a', 'b'] })
  await tick()
  online = ['a']
  await manager.checkOffline()
  assert.equal(runOf(manager, 'a')?.state, 'running')
  assert.equal(runOf(manager, 'b')?.state, 'failed')
  assert.equal(runOf(manager, 'b')?.result, '设备离线')
  assert.equal(runner.contexts.get('b')?.signal.aborted, true)
})

test('an unknown device list never fails runs', async () => {
  const { manager } = make({ maxConcurrent: 8, listOnline: async () => null })
  const task = manager.save(input())
  await manager.run(task.id, { serials: ['a'] })
  await tick()
  await manager.checkOffline()
  assert.equal(runOf(manager, 'a')?.state, 'running')
})

test('retryFailed starts only the failed devices, as a retry batch', async () => {
  const { manager, runner } = make({ maxConcurrent: 8 })
  const task = manager.save(input())
  await manager.run(task.id)
  await tick()
  runner.finish('a')
  runner.finish('b', { ok: false, result: 'x' })
  runner.finish('c', { ok: false, result: 'y' })
  await tick()

  const result = await manager.retryFailed(task.id)
  assert.deepEqual(result.started, ['b', 'c'])
  assert.equal(runOf(manager, 'a')?.state, 'succeeded')
  assert.equal(runOf(manager, 'b')?.trigger, 'retry')
  runner.finish('b')
  runner.finish('c')
  await tick()
  assert.equal(manager.snapshot().history[0].trigger, 'retry')
  await assert.rejects(manager.retryFailed(task.id), /没有失败/)
})

test('clearFinished keeps only active runs', async () => {
  const { manager, runner } = make({ maxConcurrent: 8 })
  const task = manager.save(input())
  await manager.run(task.id)
  await tick()
  runner.finish('a')
  await tick()
  manager.clearFinished(task.id)
  assert.deepEqual(manager.snapshot().runs.map((r) => r.serial).sort(), ['b', 'c'])
})

test('logs are collected per run and can be exported', async () => {
  const { manager, runner } = make({ maxConcurrent: 8 })
  const task = manager.save(input())
  const seen: string[] = []
  manager.on('log', (e) => seen.push(`${e.serial}:${e.line.text}`))
  await manager.run(task.id, { serials: ['a'] })
  await tick()
  runner.contexts.get('a')?.log('i', 'hello')
  runner.finish('a')
  await tick()
  const rows = manager.logs(task.id)
  assert.ok(rows.some((r) => r.line.text === 'hello' && r.serial === 'a'))
  assert.ok(seen.includes('a:hello'))
  assert.match(manager.logText(task.id), /\[a\] I hello/)
  assert.equal(manager.logText(task.id, 'zzz'), '')
})

test('run is refused when the script is missing or the runner is unavailable', async () => {
  const missing = make({ scriptExists: async () => false })
  const task = missing.manager.save(input())
  await assert.rejects(missing.manager.run(task.id), /脚本不存在/)

  const { manager } = make({ runner: new UnavailableRunner() })
  const t2 = manager.save(input())
  assert.equal(manager.snapshot().runner.available, false)
  await assert.rejects(manager.run(t2.id), /脚本引擎尚未接入/)
})

test('group targets resolve through the groups reported by a window', async () => {
  const { manager } = make({ maxConcurrent: 8 })
  const task = manager.save(input({ target: { kind: 'group', groupId: 'g1' } }))
  await assert.rejects(manager.run(task.id), /没有可运行的设备/)
  manager.syncGroups({ g1: { name: '抖音养号组', serials: ['a', 'b'] }, bad: { name: 1 } as never })
  assert.deepEqual(Object.keys(manager.snapshot().groups), ['g1'])
  assert.deepEqual((await manager.run(task.id)).started, ['a', 'b'])
})

test('the scheduler starts due tasks on their online devices only', async () => {
  const { manager, runner } = make({ maxConcurrent: 8, listOnline: async () => ['a', 'c'] })
  const task = manager.save(input({ schedule: { kind: 'interval', enabled: true, everyMinutes: 60 } }))
  const now = new Date(2026, 10, 26, 20, 0)
  await manager.checkSchedules(now)
  await tick()
  assert.deepEqual(runner.started.sort(), ['a', 'c'])
  assert.equal(runOf(manager, 'a')?.trigger, 'schedule')

  // not due again within the hour
  runner.finish('a')
  runner.finish('c')
  await tick()
  runner.started.length = 0
  await manager.checkSchedules(new Date(2026, 10, 26, 20, 30))
  assert.deepEqual(runner.started, [])
  await manager.checkSchedules(new Date(2026, 10, 26, 21, 0))
  await tick()
  assert.equal(runner.started.length, 2)
  assert.equal(manager.snapshot().tasks[0].id, task.id)
})

test('due schedules wait for the first device list instead of being used up at startup', async () => {
  let online: string[] = []
  const { manager, runner } = make({
    maxConcurrent: 8,
    waitForDevices: true,
    now: () => new Date(2026, 10, 27, 10, 1),
    listOnline: async () => online
  })
  manager.save(input({ schedule: { kind: 'once', enabled: true, at: '2026-11-27T10:00' } }))

  // the list is not known yet: nothing is skipped, the trigger stays
  await manager.checkSchedules()
  assert.equal(manager.snapshot().tasks[0].schedule.enabled, true)
  assert.deepEqual(manager.snapshot().history, [])
  assert.deepEqual(runner.started, [])

  online = ['a']
  manager.markDevicesLoaded()
  await tick()
  assert.deepEqual(runner.started, ['a'])
  assert.equal(manager.snapshot().tasks[0].schedule.enabled, false)
})

test('a once task turns its schedule off after it was started', async () => {
  const { manager } = make({ maxConcurrent: 8 })
  manager.save(input({ schedule: { kind: 'once', enabled: true, at: '2026-11-27T10:00' } }))
  await manager.checkSchedules(new Date(2026, 10, 27, 10, 1))
  const [task] = manager.snapshot().tasks
  assert.equal(task.schedule.enabled, false)
  assert.equal(task.nextRunAt, null)
})

test('a scheduled start with nothing to run is recorded as skipped', async () => {
  const none = make({ listOnline: async () => [] })
  none.manager.save(input({ schedule: { kind: 'interval', enabled: true, everyMinutes: 10 } }))
  await none.manager.checkSchedules(new Date(2026, 10, 26, 20, 0))
  const [entry] = none.manager.snapshot().history
  assert.equal(entry.total, 0)
  assert.match(entry.note ?? '', /没有在线/)

  const refused = make({ runner: new UnavailableRunner() })
  refused.manager.save(input({ schedule: { kind: 'interval', enabled: true, everyMinutes: 10 } }))
  await refused.manager.checkSchedules(new Date(2026, 10, 26, 20, 0))
  assert.match(refused.manager.snapshot().history[0].note ?? '', /脚本引擎/)
})

test('duplicate, setScheduleEnabled and remove', async () => {
  const { manager } = make({ maxConcurrent: 8 })
  const task = manager.save(input({ schedule: { kind: 'daily', enabled: true, time: '09:00' } }))
  await manager.run(task.id, { serials: ['a'] })

  const copy = manager.duplicate(task.id)
  assert.equal(copy.name, '自动获客 (副本)')
  assert.equal(copy.schedule.enabled, false)
  assert.deepEqual(manager.snapshot().tasks.map((t) => t.id), [task.id, copy.id])

  manager.setScheduleEnabled(copy.id, true)
  assert.equal(manager.snapshot().tasks[1].schedule.enabled, true)
  manager.save({ ...input(), id: copy.id })
  assert.throws(() => manager.setScheduleEnabled(copy.id, true), /手动任务/)

  manager.remove(task.id)
  assert.deepEqual(manager.snapshot().tasks.map((t) => t.id), [copy.id])
  assert.deepEqual(manager.snapshot().runs, [])
})

test('tasks, history and groups survive a restart', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'scrctl-tasks-'))
  try {
    const file = join(dir, 'tasks.json')
    const first = make({ file, maxConcurrent: 8 })
    const task = first.manager.save(input())
    first.manager.syncGroups({ g1: { name: '组一', serials: ['a'] } })
    await first.manager.run(task.id, { serials: ['a'] })
    await tick()
    first.runner.finish('a')
    await tick()

    const second = make({ file })
    const snapshot = second.manager.snapshot()
    assert.deepEqual(snapshot.tasks.map((t) => t.name), ['自动获客'])
    assert.equal(snapshot.history.length, 1)
    assert.deepEqual(Object.keys(snapshot.groups), ['g1'])
    assert.deepEqual(snapshot.runs, [], 'runs are not persisted')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('a damaged state file gives an empty manager', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'scrctl-tasks-'))
  try {
    const { writeFile } = await import('node:fs/promises')
    const file = join(dir, 'tasks.json')
    await writeFile(file, '{not json')
    assert.deepEqual(make({ file }).manager.snapshot().tasks, [])
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('autostartWhenReady starts a task once its group has devices', async () => {
  const { manager } = make({ maxConcurrent: 8 })
  manager.save(input({ name: '演示', target: { kind: 'group', groupId: 'g1' } }))
  manager.autostartWhenReady(['演示'])
  await tick()
  assert.deepEqual(states(manager), [])
  manager.syncGroups({ g1: { name: 'g', serials: ['a'] } })
  await tick()
  assert.deepEqual(states(manager), ['running'])
})

test('MockRunner finishes a run and reports progress and logs', async () => {
  const { manager } = make({ runner: new MockRunner({ failureRate: 0, speed: 0.001 }), maxConcurrent: 8 })
  const task = manager.save(input())
  await manager.run(task.id, { serials: ['a'] })
  for (let i = 0; i < 200 && runOf(manager, 'a')?.state !== 'succeeded'; i++) await new Promise((r) => setTimeout(r, 10))
  assert.equal(runOf(manager, 'a')?.state, 'succeeded')
  assert.match(runOf(manager, 'a')?.result ?? '', /30\/30/)
  assert.ok(manager.logs(task.id).length > 5)
})

test('MockRunner can fail, and stopping it ends the run', async () => {
  const failing = make({ runner: new MockRunner({ failureRate: 1, speed: 0.001 }), maxConcurrent: 8 })
  const t1 = failing.manager.save(input())
  await failing.manager.run(t1.id, { serials: ['a'] })
  for (let i = 0; i < 200 && runOf(failing.manager, 'a')?.state !== 'failed'; i++) await new Promise((r) => setTimeout(r, 10))
  assert.equal(runOf(failing.manager, 'a')?.state, 'failed')

  const slow = make({ runner: new MockRunner({ failureRate: 0, speed: 1 }), maxConcurrent: 8 })
  const t2 = slow.manager.save(input())
  await slow.manager.run(t2.id, { serials: ['a'] })
  await tick()
  slow.manager.stop(t2.id)
  assert.equal(runOf(slow.manager, 'a')?.state, 'stopped')
})

test('argsForDevice applies the device overrides on top of the task arguments, and always sets the serial last', () => {
  const base = { count: 3, resourcePlan: 'basic', keep: { a: 1 } }
  assert.deepEqual(argsForDevice(base, undefined, 'a'), { count: 3, resourcePlan: 'basic', keep: { a: 1 }, _serial: 'a' })
  assert.deepEqual(argsForDevice(base, { resourcePlan: 'full', count: null }, 'b'), {
    count: null,
    resourcePlan: 'full',
    keep: { a: 1 },
    _serial: 'b'
  })
  // an override cannot make a device believe it is another one
  assert.equal(argsForDevice(base, { _serial: 'x' }, 'b')._serial, 'b')
  // the task arguments themselves are never changed
  assert.deepEqual(base, { count: 3, resourcePlan: 'basic', keep: { a: 1 } })
})

test('cleanDeviceArgs drops serials without any entry', () => {
  assert.deepEqual(cleanDeviceArgs({ a: {}, b: { resourcePlan: 'full' } }), { b: { resourcePlan: 'full' } })
  assert.deepEqual(cleanDeviceArgs(undefined), {})
})

test('validateDeviceArgs checks the shape, and the serials against the target devices', () => {
  const devices = { kind: 'devices' as const, serials: ['a', 'b'] }
  assert.equal(validateDeviceArgs({}, devices), null)
  assert.equal(validateDeviceArgs({ a: { resourcePlan: 'full' } }, devices), null)
  assert.match(validateDeviceArgs([], devices) ?? '', /设备覆盖必须是 JSON 对象/)
  assert.match(validateDeviceArgs({ a: [1] }, devices) ?? '', /设备 a 的覆盖必须是 JSON 对象/)
  assert.match(validateDeviceArgs({ a: 'x' }, devices) ?? '', /设备 a 的覆盖必须是 JSON 对象/)
  assert.match(validateDeviceArgs({ z: {} }, devices) ?? '', /设备 z 不在目标设备中/)
  // group members are only known in the window, so the serial is not checked against them here
  assert.equal(validateDeviceArgs({ z: {} }, { kind: 'group', groupId: 'g1' }), null)
})

test('validateTaskInput rejects overrides for devices outside the task target', () => {
  assert.equal(validateTaskInput(input({ deviceArgs: { a: { resourcePlan: 'full' } } })), null)
  assert.equal(validateTaskInput(input()), null, 'an input without overrides is fine')
  assert.match(validateTaskInput(input({ deviceArgs: { zzz: {} } })) ?? '', /设备 zzz 不在目标设备中/)
  assert.equal(validateTaskInput(input({ target: { kind: 'group', groupId: 'g1' }, deviceArgs: { zzz: {} } })), null)
})

test('save keeps only the overrides that have entries', () => {
  const { manager } = make()
  const task = manager.save(input({ deviceArgs: { a: {}, b: { resourcePlan: 'full' } } }))
  assert.deepEqual(task.deviceArgs, { b: { resourcePlan: 'full' } })
  assert.deepEqual(manager.snapshot().tasks[0].deviceArgs, { b: { resourcePlan: 'full' } })
})

test('each device gets the task arguments with its own overrides, and its own serial', async () => {
  const { manager, runner } = make({ maxConcurrent: 8 })
  const task = manager.save(input({ args: '{"count":3,"resourcePlan":"basic"}', deviceArgs: { b: { resourcePlan: 'full', count: 9 } } }))
  await manager.run(task.id)
  await tick()

  assert.deepEqual(runner.contexts.get('a')?.args, { count: 3, resourcePlan: 'basic', _serial: 'a' })
  assert.deepEqual(runner.contexts.get('b')?.args, { count: 9, resourcePlan: 'full', _serial: 'b' })
  assert.deepEqual(runner.contexts.get('c')?.args, { count: 3, resourcePlan: 'basic', _serial: 'c' })
  assert.equal(manager.snapshot().tasks[0].args, '{"count":3,"resourcePlan":"basic"}', 'the shared arguments stay as they are')
})

test('tasks saved before per-device arguments load with no overrides', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'scrctl-tasks-'))
  try {
    const file = join(dir, 'tasks.json')
    const old = {
      id: 't-old',
      name: '旧任务',
      project: 'SCR-DOUYIN-082',
      entry: 'src/main_flow.js',
      args: '{}',
      target: { kind: 'devices', serials: ['a'] },
      schedule: { kind: 'manual', enabled: false },
      timeoutSeconds: 0,
      retries: 0,
      createdAt: '2026-01-01T00:00:00.000Z'
    }
    await writeFile(file, JSON.stringify({ version: 1, tasks: [old], history: [], groups: {} }))
    const { manager } = make({ file })
    assert.equal(manager.snapshot().tasks.length, 1)
    assert.deepEqual(manager.snapshot().tasks[0].deviceArgs, {})
    assert.equal(manager.snapshot().tasks[0].nextTaskId, '')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('MockRunner shows each device its own arguments and serial when the script starts', async () => {
  const { manager } = make({ runner: new MockRunner({ failureRate: 0, speed: 0.001 }), maxConcurrent: 8 })
  const task = manager.save(input({ deviceArgs: { b: { resourcePlan: 'full' } } }))
  await manager.run(task.id, { serials: ['a', 'b'] })
  for (let i = 0; i < 200 && (runOf(manager, 'a')?.state !== 'succeeded' || runOf(manager, 'b')?.state !== 'succeeded'); i++) {
    await new Promise((r) => setTimeout(r, 10))
  }
  const startLine = (serial: string): string => manager.logs(task.id).find((r) => r.serial === serial && r.line.text.startsWith('脚本启动'))?.line.text ?? ''
  assert.match(startLine('a'), /"_serial":"a"/)
  assert.doesNotMatch(startLine('a'), /resourcePlan/)
  assert.match(startLine('b'), /"resourcePlan":"full"/)
  assert.match(startLine('b'), /"_serial":"b"/)
  assert.match(startLine('b'), /"count":3/, 'the shared arguments are kept')
})

test('renameDevice moves a target and its override to the new serial, and keeps an override the new serial already has', () => {
  const { manager } = make()
  manager.save(input({ target: { kind: 'devices', serials: ['a', 'b'] }, deviceArgs: { a: { count: 1 }, b: { count: 2 } } }))

  manager.renameDevice('a', 'x')
  const [moved] = manager.snapshot().tasks
  assert.deepEqual(moved.target, { kind: 'devices', serials: ['x', 'b'] })
  assert.deepEqual(moved.deviceArgs, { x: { count: 1 }, b: { count: 2 } })

  // the new serial already has its own override: that one wins, the old entry is dropped
  manager.renameDevice('b', 'x')
  const [merged] = manager.snapshot().tasks
  assert.deepEqual(merged.target, { kind: 'devices', serials: ['x'] })
  assert.deepEqual(merged.deviceArgs, { x: { count: 1 } })

  // a serial that no task uses changes nothing
  manager.renameDevice('nope', 'y')
  assert.deepEqual(manager.snapshot().tasks[0].deviceArgs, { x: { count: 1 } })
})

test('renameDevice leaves group targets alone, the groups follow the device in the window', () => {
  const { manager } = make()
  manager.save(input({ target: { kind: 'group', groupId: 'g1' }, deviceArgs: { a: { count: 1 } } }))
  manager.renameDevice('a', 'x')
  const [task] = manager.snapshot().tasks
  assert.deepEqual(task.target, { kind: 'group', groupId: 'g1' })
  assert.deepEqual(task.deviceArgs, { x: { count: 1 } })
})

test('removeDevice strips a serial from device targets and per-device overrides', () => {
  const { manager } = make()
  manager.save(input({ target: { kind: 'devices', serials: ['a', 'b'] }, deviceArgs: { a: { count: 1 }, b: { count: 2 } } }))

  manager.removeDevice('a')
  const [task] = manager.snapshot().tasks
  assert.deepEqual(task.target, { kind: 'devices', serials: ['b'] })
  assert.deepEqual(task.deviceArgs, { b: { count: 2 } })

  // a serial that no task uses changes nothing
  manager.removeDevice('nope')
  assert.deepEqual(manager.snapshot().tasks[0].deviceArgs, { b: { count: 2 } })

  // the last serial can be stripped, leaving an empty target
  manager.removeDevice('b')
  const [empty] = manager.snapshot().tasks
  assert.deepEqual(empty.target, { kind: 'devices', serials: [] })
  assert.deepEqual(empty.deviceArgs, {})
})

test('removeDevice leaves group targets alone but still drops that serial\'s overrides', () => {
  const { manager } = make()
  manager.save(input({ target: { kind: 'group', groupId: 'g1' }, deviceArgs: { a: { count: 1 }, b: { count: 2 } } }))
  manager.removeDevice('a')
  const [task] = manager.snapshot().tasks
  assert.deepEqual(task.target, { kind: 'group', groupId: 'g1' })
  assert.deepEqual(task.deviceArgs, { b: { count: 2 } })
})

const flushChain = async (): Promise<void> => {
  await Promise.resolve()
  await tick()
}

test('a succeeded device run chains to the next task on the same device', async () => {
  const { manager, runner } = make({ maxConcurrent: 8 })
  const second = manager.save(input({ name: '乙', target: { kind: 'devices', serials: ['a'] } }))
  const first = manager.save(input({ name: '甲', nextTaskId: second.id, target: { kind: 'devices', serials: ['a'] } }))

  await manager.run(first.id, { serials: ['a'] })
  await tick()
  runner.finish('a')
  await flushChain()

  const chained = manager.snapshot().runs.find((r) => r.taskId === second.id && r.serial === 'a')
  assert.equal(chained?.trigger, 'chain')
  assert.equal(chained?.state, 'running')
  assert.equal(runner.started.filter((s) => s === 'a').length, 2)
})

test('failed or stopped runs do not chain', async () => {
  const { manager, runner } = make({ maxConcurrent: 8 })
  const second = manager.save(input({ name: '乙' }))
  const first = manager.save(input({ name: '甲', nextTaskId: second.id }))

  await manager.run(first.id, { serials: ['a'] })
  await tick()
  runner.finish('a', { ok: false, result: '挂了' })
  await flushChain()
  assert.equal(manager.snapshot().runs.some((r) => r.taskId === second.id), false)

  await manager.run(first.id, { serials: ['b'] })
  await tick()
  manager.stop(first.id, ['b'])
  await flushChain()
  assert.equal(manager.snapshot().runs.some((r) => r.taskId === second.id), false)
})

test('devices that succeed in the same tick coalesce into one chained start', async () => {
  const { manager, runner } = make({ maxConcurrent: 8 })
  const second = manager.save(input({ name: '乙' }))
  const first = manager.save(input({ name: '甲', nextTaskId: second.id }))

  await manager.run(first.id, { serials: ['a', 'b', 'c'] })
  await tick()
  runner.finish('a')
  runner.finish('b')
  runner.finish('c')
  await flushChain()

  const history = manager.snapshot().history.filter((h) => h.taskId === second.id)
  assert.equal(history.length, 0, 'second batch still running')
  const chained = manager.snapshot().runs.filter((r) => r.taskId === second.id)
  assert.equal(chained.length, 3)
  assert.ok(chained.every((r) => r.trigger === 'chain'))
  assert.equal(new Set(chained.map((r) => r.batchId)).size, 1, 'one coalesced batch')
})

test('chain hops across multiple tasks on one device', async () => {
  const { manager, runner } = make({ maxConcurrent: 8 })
  const third = manager.save(input({ name: '丙', target: { kind: 'devices', serials: ['a'] } }))
  const second = manager.save(input({ name: '乙', nextTaskId: third.id, target: { kind: 'devices', serials: ['a'] } }))
  const first = manager.save(input({ name: '甲', nextTaskId: second.id, target: { kind: 'devices', serials: ['a'] } }))

  await manager.run(first.id, { serials: ['a'] })
  await tick()
  runner.finish('a')
  await flushChain()
  runner.finish('a')
  await flushChain()

  assert.equal(manager.snapshot().runs.find((r) => r.taskId === first.id)?.state, 'succeeded')
  assert.equal(manager.snapshot().runs.find((r) => r.taskId === second.id)?.state, 'succeeded')
  assert.equal(manager.snapshot().runs.find((r) => r.taskId === third.id)?.state, 'running')
  assert.equal(manager.snapshot().runs.find((r) => r.taskId === third.id)?.trigger, 'chain')
})

test('nextTaskId rejects self links and cycles; remove clears inbound links', () => {
  const { manager } = make()
  const a = manager.save(input({ name: '甲' }))
  assert.throws(() => manager.save({ ...input({ name: '甲', nextTaskId: a.id }), id: a.id }), /自己/)

  const b = manager.save(input({ name: '乙', nextTaskId: a.id }))
  assert.throws(() => manager.save({ ...input({ name: '甲', nextTaskId: b.id }), id: a.id }), /环/)

  manager.save({ ...input({ name: '乙', nextTaskId: '' }), id: b.id })
  manager.save({ ...input({ name: '甲', nextTaskId: b.id }), id: a.id })
  assert.equal(manager.snapshot().tasks.find((t) => t.id === a.id)?.nextTaskId, b.id)

  manager.remove(b.id)
  assert.equal(manager.snapshot().tasks.find((t) => t.id === a.id)?.nextTaskId, '')
})

test('chain depth stops after MAX_TASK_CHAIN_DEPTH hops', async () => {
  const { manager, runner } = make({ maxConcurrent: 8 })
  const tasks = []
  for (let i = 0; i <= MAX_TASK_CHAIN_DEPTH + 1; i++) {
    tasks.push(manager.save(input({ name: `链${i}`, target: { kind: 'devices', serials: ['a'] } })))
  }
  for (let i = 0; i < tasks.length - 1; i++) {
    manager.save({ ...input({ name: `链${i}`, nextTaskId: tasks[i + 1].id, target: { kind: 'devices', serials: ['a'] } }), id: tasks[i].id })
  }

  await manager.run(tasks[0].id, { serials: ['a'] })
  for (let i = 0; i <= MAX_TASK_CHAIN_DEPTH; i++) {
    await tick()
    runner.finish('a')
    await flushChain()
  }

  const lastAllowed = tasks[MAX_TASK_CHAIN_DEPTH]
  const beyond = tasks[MAX_TASK_CHAIN_DEPTH + 1]
  assert.equal(manager.snapshot().runs.find((r) => r.taskId === lastAllowed.id)?.state, 'succeeded')
  assert.equal(manager.snapshot().runs.some((r) => r.taskId === beyond.id), false)
  assert.ok(manager.logs(lastAllowed.id).some((row) => row.line.text.includes('上限')))
})

test('a failed chain start does not break the finished run', async () => {
  const { manager, runner } = make({
    maxConcurrent: 8,
    scriptExists: async (project, entry) => !(project === 'SCR-DOUYIN-082' && entry === 'src/missing.js')
  })
  const second = manager.save(input({ name: '乙', entry: 'src/missing.js' }))
  const first = manager.save(input({ name: '甲', nextTaskId: second.id }))

  await manager.run(first.id, { serials: ['a'] })
  await tick()
  runner.finish('a')
  await flushChain()

  assert.equal(runOf(manager, 'a')?.state, 'succeeded')
  assert.equal(manager.snapshot().runs.some((r) => r.taskId === second.id), false)
})
