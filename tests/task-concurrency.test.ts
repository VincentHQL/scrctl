import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { getTaskConfig, initTaskConfig, parseMaxConcurrent, setTaskConfig } from '../src/main/tasks/config.ts'
import { TaskQueue } from '../src/main/queue.ts'

const tick = (): Promise<void> => new Promise((resolve) => setImmediate(resolve))

/** a job that stays running until the test opens its gate */
function gated(): { job: () => Promise<void>; open: () => void } {
  let open!: () => void
  const gate = new Promise<void>((resolve) => (open = resolve))
  return { job: () => gate, open }
}

test('raising the limit starts the waiting jobs at once', async () => {
  const queue = new TaskQueue(1)
  const started: number[] = []
  const gates = [0, 1, 2].map((i) => {
    const g = gated()
    return { ...g, run: () => queue.add(async () => (started.push(i), g.job())) }
  })
  const jobs = gates.map((g) => g.run())
  await tick()
  assert.deepEqual(started, [0])
  assert.equal(queue.pending, 2)

  queue.setConcurrency(3)
  await tick()
  assert.deepEqual(started, [0, 1, 2])
  assert.equal(queue.pending, 0)
  assert.equal(queue.concurrency, 3)

  gates.forEach((g) => g.open())
  await Promise.all(jobs)
})

test('lowering the limit lets the running jobs finish and starts nothing new until fewer run', async () => {
  const queue = new TaskQueue(3)
  const started: number[] = []
  const gates = [0, 1, 2, 3].map((i) => {
    const g = gated()
    return { ...g, run: () => queue.add(async () => (started.push(i), g.job())) }
  })
  const jobs = gates.map((g) => g.run())
  await tick()
  assert.deepEqual(started, [0, 1, 2])
  assert.equal(queue.pending, 1)

  queue.setConcurrency(1)
  gates[0].open()
  await tick()
  assert.deepEqual(started, [0, 1, 2], 'two still run, the limit is one')

  gates[1].open()
  await tick()
  assert.deepEqual(started, [0, 1, 2], 'one still runs, which is not fewer than one')

  gates[2].open()
  await tick()
  assert.deepEqual(started, [0, 1, 2, 3], 'nothing runs, so the waiting job starts')

  gates[3].open()
  await Promise.all(jobs)
})

test('the setting accepts whole numbers in range only', () => {
  assert.equal(parseMaxConcurrent(1), 1)
  assert.equal(parseMaxConcurrent(16), 16)
  assert.equal(parseMaxConcurrent('4'), 4)
  assert.equal(parseMaxConcurrent(0), null)
  assert.equal(parseMaxConcurrent(17), null)
  assert.equal(parseMaxConcurrent(2.5), null)
  assert.equal(parseMaxConcurrent(''), null)
  assert.equal(parseMaxConcurrent('x'), null)
  assert.equal(parseMaxConcurrent(undefined), null)
})

test('a saved setting is kept, survives a restart and a damaged file falls back to the last value', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'scrctl-task-config-'))
  const file = join(dir, 'tasks-config.json')
  try {
    initTaskConfig(file)
    assert.deepEqual(setTaskConfig({ maxConcurrent: 0 }), { ok: false, error: 'invalidConcurrency' })
    assert.deepEqual(setTaskConfig({ maxConcurrent: 5 }), { ok: true, config: { maxConcurrent: 5 } })
    assert.equal(getTaskConfig().maxConcurrent, 5)
    assert.deepEqual(JSON.parse(await readFile(file, 'utf8')), { maxConcurrent: 5 })

    initTaskConfig(file)
    assert.equal(getTaskConfig().maxConcurrent, 5)

    await writeFile(file, '{ not json')
    initTaskConfig(file)
    assert.equal(getTaskConfig().maxConcurrent, 5)
  } finally {
    initTaskConfig(null)
    setTaskConfig({ maxConcurrent: 8 })
    await rm(dir, { recursive: true, force: true })
  }
})
