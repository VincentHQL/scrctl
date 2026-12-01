import assert from 'node:assert/strict'
import { test } from 'node:test'
import { runScriptTest, stopScriptTest } from '../src/main/scriptTest.ts'
import { DeviceRuns } from '../src/main/tasks/deviceRuns.ts'
import type { TaskRunContext, TaskRunner } from '../src/main/tasks/runner.ts'

/** A runner that finishes only when the test aborts it. */
function hanging(): TaskRunner & { seen: TaskRunContext[] } {
  const seen: TaskRunContext[] = []
  return {
    seen,
    info: { available: true, simulated: false, message: '' },
    run(ctx) {
      seen.push(ctx)
      return new Promise((resolve, reject) => {
        ctx.signal.addEventListener('abort', () => reject(ctx.signal.reason), { once: true })
        if (ctx.signal.aborted) reject(ctx.signal.reason)
      })
    }
  }
}

const request = { project: 'test', entry: 'src/main.js', serial: '10.0.0.1:5555' }

test('a test run hands the project and entry to the engine, with only the device serial as argument', async () => {
  const runner = hanging()
  const running = runScriptTest(request, runner, () => undefined)
  assert.equal(runner.seen[0]?.task.project, 'test')
  assert.equal(runner.seen[0]?.task.entry, 'src/main.js')
  assert.deepEqual(runner.seen[0]?.args, { _serial: request.serial })
  await assert.rejects(runScriptTest(request, runner, () => undefined))
  stopScriptTest()
  const outcome = await running
  assert.equal(outcome.ok, false)
})

test('a test run takes the device, and a task lock on that device refuses the test', async () => {
  const devices = new DeviceRuns()
  const runner = hanging()
  const running = runScriptTest(request, runner, () => undefined, devices)
  assert.equal(devices.claim(request.serial), false)
  stopScriptTest()
  await running
  assert.equal(devices.claim(request.serial), true)

  const blocked = hanging()
  await assert.rejects(runScriptTest(request, blocked, () => undefined, devices), /已有脚本/)
  assert.equal(blocked.seen.length, 0)
})

test('a test run refuses a path that leaves the project', async () => {
  const runner = hanging()
  await assert.rejects(runScriptTest({ ...request, entry: '../x.js' }, runner, () => undefined))
  assert.equal(runner.seen.length, 0)
})
