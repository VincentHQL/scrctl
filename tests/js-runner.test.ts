import assert from 'node:assert/strict'
import type { ChildProcess } from 'node:child_process'
import { EventEmitter } from 'node:events'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PassThrough } from 'node:stream'
import { test } from 'node:test'
import {
  JsRunner,
  LineBuffer,
  errorSummary,
  outcomeOf,
  parseRunnerLine,
  shellQuote,
  type JsRunnerAdb
} from '../src/main/tasks/jsRunner.ts'
import type { TaskRunContext } from '../src/main/tasks/runner.ts'
import type { TaskDef, TaskLogLevel } from '../src/shared/types.ts'

const tick = (): Promise<void> => new Promise((resolve) => setImmediate(resolve))

/* ---- protocol ---- */

test('parseRunnerLine reads the three message types of the engine', () => {
  assert.deepEqual(parseRunnerLine('{"t":"log","lv":"i","msg":"hello"}'), { kind: 'log', level: 'i', text: 'hello' })
  assert.deepEqual(parseRunnerLine('{"t":"log","lv":"w","msg":"careful"}'), { kind: 'log', level: 'w', text: 'careful' })
  assert.deepEqual(parseRunnerLine('{"t":"log","lv":"e","msg":"bad"}'), { kind: 'log', level: 'e', text: 'bad' })
  assert.deepEqual(parseRunnerLine('{"t":"exit","code":3}'), { kind: 'exit', code: 3 })
  assert.deepEqual(parseRunnerLine('{"t":"error","msg":"boom","file":"main.js","line":12,"stack":"at x"}'), {
    kind: 'error',
    message: 'boom',
    file: 'main.js',
    line: 12,
    stack: 'at x'
  })
})

test('unknown log levels are plain info, debug included', () => {
  assert.equal((parseRunnerLine('{"t":"log","lv":"d","msg":"x"}') as { level: TaskLogLevel }).level, 'i')
  assert.equal((parseRunnerLine('{"t":"log","lv":"zzz","msg":"x"}') as { level: TaskLogLevel }).level, 'i')
})

test('lines that are not the protocol come back as raw text, blank lines are dropped', () => {
  assert.deepEqual(parseRunnerLine('app_process: not found'), { kind: 'raw', text: 'app_process: not found' })
  assert.deepEqual(parseRunnerLine('{"t":"other"}'), { kind: 'raw', text: '{"t":"other"}' })
  assert.deepEqual(parseRunnerLine('42'), { kind: 'raw', text: '42' })
  assert.equal(parseRunnerLine('   '), null)
  assert.equal(parseRunnerLine(''), null)
  assert.deepEqual(parseRunnerLine('{"t":"exit","code":0}\r'), { kind: 'exit', code: 0 })
})

test('LineBuffer joins lines and characters that arrive in pieces', () => {
  const buffer = new LineBuffer()
  assert.deepEqual(buffer.push(Buffer.from('{"a":1}\n{"b"')), ['{"a":1}'])
  assert.deepEqual(buffer.push(Buffer.from(':2}\n')), ['{"b":2}'])

  // a three byte character cut in the middle
  const bytes = Buffer.from('点击\n')
  assert.deepEqual(buffer.push(bytes.subarray(0, 4)), [])
  assert.deepEqual(buffer.push(bytes.subarray(4)), ['点击'])

  buffer.push('tail without newline')
  assert.deepEqual(buffer.flush(), ['tail without newline'])
  assert.deepEqual(buffer.flush(), [])
})

test('shellQuote makes one word of anything', () => {
  assert.equal(shellQuote('--entry=src/main.js'), "'--entry=src/main.js'")
  assert.equal(shellQuote("a b'c"), `'a b'\\''c'`)
  assert.equal(shellQuote('$(reboot)'), "'$(reboot)'")
})

test('errorSummary adds where the script failed', () => {
  assert.equal(errorSummary({ message: 'boom' }), 'boom')
  assert.equal(errorSummary({ message: 'boom', file: 'a.js' }), 'boom (a.js)')
  assert.equal(errorSummary({ message: 'boom', file: 'a.js', line: 4 }), 'boom (a.js:4)')
})

test('outcomeOf maps the exit code to a run result', () => {
  assert.equal(outcomeOf({ exitCode: 0, error: null, tail: '' }).ok, true)

  const failed = outcomeOf({ exitCode: 1, error: { message: 'boom', file: 'a.js', line: 4 }, tail: '' })
  assert.equal(failed.ok, false)
  assert.ok(failed.result.includes('boom (a.js:4)'))

  const noMessage = outcomeOf({ exitCode: 1, error: null, tail: '' })
  assert.equal(noMessage.ok, false)
  assert.ok(noMessage.result.includes('1'))

  const config = outcomeOf({ exitCode: 2, error: { message: 'project.json is not a valid JSON object' }, tail: '' })
  assert.equal(config.ok, false)
  assert.ok(config.result.includes('project.json is not a valid JSON object'))

  const killed = outcomeOf({ exitCode: null, error: null, tail: 'Killed' })
  assert.equal(killed.ok, false)
  assert.ok(killed.result.includes('Killed'))
  assert.equal(outcomeOf({ exitCode: null, error: null, tail: '' }).ok, false)

  const busy = outcomeOf({ exitCode: 3, error: { message: 'another script engine is already running on this device' }, tail: '' })
  assert.equal(busy.ok, false)
  assert.match(busy.result, /已有脚本引擎/)
})

/* ---- running on a (fake) device ---- */

class FakeChild extends EventEmitter {
  readonly stdout = new PassThrough()
  readonly stderr = new PassThrough()
  killed = false

  kill(): boolean {
    this.killed = true
    setImmediate(() => this.emit('close', null))
    return true
  }

  line(text: string): void {
    this.stdout.write(`${text}\n`)
  }

  finish(code: number | null = 0): void {
    this.stdout.end()
    this.stderr.end()
    setImmediate(() => this.emit('close', code))
  }
}

interface FakeAdb extends JsRunnerAdb {
  calls: string[][]
  /** the content of every local file at the time it was pushed, by remote path */
  pushed: Map<string, string>
  child: FakeChild | null
  spawned: Promise<FakeChild>
  failWhen: (args: string[]) => string | null
}

function fakeAdb(): FakeAdb {
  let resolveSpawned!: (child: FakeChild) => void
  const adb: FakeAdb = {
    calls: [],
    pushed: new Map(),
    child: null,
    spawned: new Promise((resolve) => (resolveSpawned = resolve)),
    failWhen: () => null,
    async run(args) {
      adb.calls.push(args)
      const failure = adb.failWhen(args)
      if (failure) return { code: 1, stdout: '', stderr: failure }
      const push = args.indexOf('push')
      if (push >= 0 && !args[push + 1].endsWith('/.') && !args[push + 1].endsWith('js.jar') && !args[push + 1].endsWith('jsrunner')) {
        adb.pushed.set(args[push + 2], await readFile(args[push + 1], 'utf8'))
      }
      return { code: 0, stdout: '', stderr: '' }
    },
    spawn(args) {
      adb.calls.push(args)
      adb.child = new FakeChild()
      resolveSpawned(adb.child)
      return adb.child as unknown as ChildProcess
    }
  }
  return adb
}

function taskDef(over: Partial<TaskDef> = {}): TaskDef {
  return {
    id: 't_abc',
    name: 'demo',
    project: 'proj',
    entry: 'src/main.js',
    args: '{}',
    deviceArgs: {},
    target: { kind: 'devices', serials: ['dev1'] },
    schedule: { kind: 'manual', enabled: false },
    timeoutSeconds: 0,
    retries: 0,
    nextTaskId: '',
    createdAt: new Date().toISOString(),
    ...over
  }
}

function makeCtx(over: Partial<TaskRunContext> = {}): { ctx: TaskRunContext; logs: Array<[TaskLogLevel, string]>; state: { running: number } } {
  const logs: Array<[TaskLogLevel, string]> = []
  const state = { running: 0 }
  const ctx: TaskRunContext = {
    task: taskDef(),
    serial: 'dev1',
    args: { count: 3 },
    signal: new AbortController().signal,
    running: () => void state.running++,
    progress: () => undefined,
    log: (level, text) => void logs.push([level, text]),
    ...over
  }
  return { ctx, logs, state }
}

async function withRunner(
  run: (env: { adb: FakeAdb; runner: JsRunner; root: string }) => Promise<void>,
  jarExists = true
): Promise<void> {
  const root = await mkdtemp(join(tmpdir(), 'scrctl-jsrunner-test-'))
  try {
    await mkdir(join(root, 'proj', 'src'), { recursive: true })
    await writeFile(join(root, 'proj', 'src', 'main.js'), '// main')
    const adb = fakeAdb()
    const runner = new JsRunner({
      adb,
      jarFile: '/app/resources/jsrunner',
      scriptsRoot: () => root,
      fileExists: () => jarExists,
      newRunId: () => 'r1'
    })
    await run({ adb, runner, root })
  } finally {
    await rm(root, { recursive: true, force: true })
  }
}

const shellOf = (call: string[]): string => call[call.indexOf('shell') + 1]

/** the engine process started after `previous`: `adb.spawned` only ever resolves with the first one */
async function nextChild(adb: FakeAdb, previous: FakeChild): Promise<FakeChild> {
  // a run reads and writes real files before it starts the engine, so wait for time, not for a number of ticks:
  // a slow runner (Windows, a busy CI box) needs far longer than 500 event loop turns
  const deadline = Date.now() + 10_000
  while (Date.now() < deadline) {
    if (adb.child && adb.child !== previous) return adb.child
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
  throw new Error('no engine was started')
}

test('info follows the engine file', async () => {
  await withRunner(async ({ runner }) => assert.equal(runner.info.available, true))
  await withRunner(async ({ runner }) => {
    assert.equal(runner.info.available, false)
    assert.ok(runner.info.message.length > 0)
  }, false)
})

test('a run pushes the engine, the project and the arguments, then starts the engine', async () => {
  await withRunner(async ({ adb, runner }) => {
    const { ctx, logs, state } = makeCtx()
    const running = runner.run(ctx)
    const child = await adb.spawned
    assert.equal(state.running, 1)

    // the arguments are handed over untouched, merging with project.json happens in the engine
    assert.equal(adb.pushed.get('/data/local/tmp/.scrctl/t_abc-r1/args.json'), '{"count":3}')

    child.line('{"t":"log","lv":"i","msg":"hello"}')
    child.line('{"t":"log","lv":"w","msg":"careful"}')
    child.line('not json')
    child.line('{"t":"exit","code":0}')
    await tick()
    child.finish(0)

    const outcome = await running
    assert.equal(outcome.ok, true)
    assert.deepEqual(
      logs.filter(([level]) => level !== 'sys'),
      [['i', 'hello'], ['w', 'careful'], ['w', 'not json']]
    )

    const [prepare, engine, project, args] = adb.calls
    assert.deepEqual(prepare.slice(0, 3), ['-s', 'dev1', 'shell'])
    assert.ok(shellOf(prepare).includes('rm -rf /data/local/tmp/.scrctl/t_abc-r1'))
    assert.deepEqual(engine.slice(0, 4), ['-s', 'dev1', 'push', '/app/resources/jsrunner'])
    assert.equal(engine[4], '/data/local/tmp/.scrctl/t_abc-r1/js.jar')
    // the local side is a host path: on Windows it is `C:\...\proj/.`
    assert.ok(project[3].replaceAll('\\', '/').endsWith('/proj/.'), project[3])
    assert.equal(project[4], '/data/local/tmp/.scrctl/t_abc-r1/project')
    assert.equal(args[4], '/data/local/tmp/.scrctl/t_abc-r1/args.json')

    const start = adb.calls.find((call) => shellOf(call)?.includes('app_process'))!
    const command = shellOf(start)
    assert.ok(!command.includes('flock'), 'the device has no usable flock, the engine takes the lock itself')
    assert.ok(command.includes('CLASSPATH=/data/local/tmp/.scrctl/t_abc-r1/js.jar'))
    assert.ok(command.includes('com.scrctl.jsrunner.Main /data/local/tmp/.scrctl/t_abc-r1/project'))
    assert.ok(command.includes("'--entry=src/main.js'"))
    assert.ok(command.includes('--args=/data/local/tmp/.scrctl/t_abc-r1/args.json'))
    assert.ok(!command.includes('base64'))

    // the device folder is removed at the end
    const last = adb.calls[adb.calls.length - 1]
    assert.equal(shellOf(last), 'rm -rf /data/local/tmp/.scrctl/t_abc-r1')
  })
})

test('an engine that finds the device lock taken exits 3, and the run says so', async () => {
  await withRunner(async ({ adb, runner }) => {
    const { ctx, state } = makeCtx()
    const running = runner.run(ctx)
    const child = await adb.spawned
    child.line('{"t":"error","msg":"another script engine is already running on this device"}')
    child.line('{"t":"exit","code":3}')
    await tick()
    child.finish(3)
    const outcome = await running
    assert.equal(outcome.ok, false)
    assert.match(outcome.result, /已有脚本引擎/)
    assert.equal(state.running, 1, 'only the start is counted, the engine never ran the script')
    // the refused run removes only its own folder
    assert.equal(shellOf(adb.calls[adb.calls.length - 1]), 'rm -rf /data/local/tmp/.scrctl/t_abc-r1')
  })
})

test('every run gets its own device folder, so a refused start never touches another run', async () => {
  const ids = ['r1', 'r2']
  const root = await mkdtemp(join(tmpdir(), 'scrctl-jsrunner-ids-'))
  try {
    await mkdir(join(root, 'proj'), { recursive: true })
    await writeFile(join(root, 'proj', 'project.json'), '{}')
    const adb = fakeAdb()
    const runner = new JsRunner({
      adb,
      jarFile: '/app/resources/jsrunner',
      scriptsRoot: () => root,
      fileExists: () => true,
      newRunId: () => ids.shift()!
    })
    const first = runner.run(makeCtx({ task: taskDef({ project: 'proj' }) }).ctx)
    const firstChild = await adb.spawned
    firstChild.finish(0)
    await first

    const second = runner.run(makeCtx({ task: taskDef({ project: 'proj' }) }).ctx)
    const secondChild = await nextChild(adb, firstChild)
    secondChild.finish(0)
    await second

    const pushes = adb.calls.filter((call) => call.includes('push')).map((call) => call[call.indexOf('push') + 2])
    assert.ok(pushes.some((path) => path.endsWith('t_abc-r1/args.json')))
    assert.ok(pushes.some((path) => path.endsWith('t_abc-r2/args.json')))
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('an entry with shell characters stays one argument', async () => {
  await withRunner(async ({ adb, runner }) => {
    const { ctx } = makeCtx({ task: taskDef({ entry: "x y';reboot;'.js" }) })
    const running = runner.run(ctx)
    const child = await adb.spawned
    child.finish(0)
    await running
    const command = shellOf(adb.calls.find((call) => shellOf(call)?.includes('app_process'))!)
    assert.ok(command.includes(`'--entry=x y'\\'';reboot;'\\''.js'`))
  })
})

test('a script error fails the run with the message and where it happened', async () => {
  await withRunner(async ({ adb, runner }) => {
    const { ctx, logs } = makeCtx()
    const running = runner.run(ctx)
    const child = await adb.spawned
    child.line('{"t":"error","msg":"TypeError: x is not a function","file":"src/main.js","line":7}')
    child.line('{"t":"exit","code":1}')
    await tick()
    child.finish(1)
    const outcome = await running
    assert.equal(outcome.ok, false)
    assert.ok(outcome.result.includes('TypeError: x is not a function (src/main.js:7)'))
    assert.ok(logs.some(([level, text]) => level === 'e' && text.includes('src/main.js:7')))
  })
})

test('exit code 2 is reported as a project configuration error', async () => {
  await withRunner(async ({ adb, runner }) => {
    const { ctx } = makeCtx()
    const running = runner.run(ctx)
    const child = await adb.spawned
    child.line('{"t":"error","msg":"project.json is not a valid JSON object: Unterminated object"}')
    child.line('{"t":"exit","code":2}')
    await tick()
    child.finish(2)
    const outcome = await running
    assert.equal(outcome.ok, false)
    assert.ok(outcome.result.includes('project.json is not a valid JSON object'))
  })
})

test('an engine that dies without an exit line fails the run', async () => {
  await withRunner(async ({ adb, runner }) => {
    const { ctx } = makeCtx()
    const running = runner.run(ctx)
    const child = await adb.spawned
    child.stderr.write('Killed\n')
    await tick()
    child.finish(137)
    const outcome = await running
    assert.equal(outcome.ok, false)
    assert.ok(outcome.result.includes('Killed'))
  })
})

test('a failing push ends the run before the engine starts, and the device folder is cleaned', async () => {
  await withRunner(async ({ adb, runner }) => {
    adb.failWhen = (args) => (args.includes('push') && args[3] === '/app/resources/jsrunner' ? 'no space left' : null)
    const { ctx, state } = makeCtx()
    const outcome = await runner.run(ctx)
    assert.equal(outcome.ok, false)
    assert.ok(outcome.result.includes('no space left'))
    assert.equal(adb.child, null)
    assert.equal(state.running, 0)
    assert.equal(shellOf(adb.calls[adb.calls.length - 1]), 'rm -rf /data/local/tmp/.scrctl/t_abc-r1')
  })
})

test('stopping a run asks the device to kill the engine and ends the local adb', async () => {
  await withRunner(async ({ adb, runner }) => {
    const controller = new AbortController()
    const { ctx } = makeCtx({ signal: controller.signal })
    const running = runner.run(ctx)
    const assertion = assert.rejects(running, (error: unknown) => error === 'stop')
    const child = await adb.spawned

    controller.abort('stop')
    await assertion

    assert.equal(child.killed, true)
    assert.ok(adb.calls.some((call) => shellOf(call)?.includes('kill $(cat /data/local/tmp/.scrctl/t_abc-r1/pid)')))
    assert.equal(shellOf(adb.calls[adb.calls.length - 1]), 'rm -rf /data/local/tmp/.scrctl/t_abc-r1')
  })
})

test('settle waits for a stopped run to kill its engine and remove its device folder', async () => {
  await withRunner(async ({ adb, runner }) => {
    const controller = new AbortController()
    const { ctx } = makeCtx({ signal: controller.signal })
    const running = runner.run(ctx).catch(() => undefined)
    await adb.spawned
    controller.abort('stop')
    await runner.settle()
    assert.equal(shellOf(adb.calls[adb.calls.length - 1]), 'rm -rf /data/local/tmp/.scrctl/t_abc-r1')
    await running
  })
})

test('a run stopped while it is still pushing never starts the engine', async () => {
  await withRunner(async ({ adb, runner }) => {
    const controller = new AbortController()
    const { ctx } = makeCtx({ signal: controller.signal })
    controller.abort('stop')
    await assert.rejects(runner.run(ctx), (error: unknown) => error === 'stop')
    assert.equal(adb.child, null)
  })
})

test('a missing project or workspace is an error', async () => {
  await withRunner(async ({ runner }) => {
    await assert.rejects(runner.run(makeCtx({ task: taskDef({ project: 'nope' }) }).ctx), /nope/)
    await assert.rejects(runner.run(makeCtx({ task: taskDef({ project: '../escape' }) }).ctx))
  })

  const adb = fakeAdb()
  const noWorkspace = new JsRunner({ adb, jarFile: '/x', scriptsRoot: () => null, fileExists: () => true })
  await assert.rejects(noWorkspace.run(makeCtx().ctx))
})
