import './helpers/register.mjs'
import assert from 'node:assert/strict'
import { chmodSync, mkdtempSync, readFileSync, writeFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

// A fake `adb` that records its arguments and answers `disconnect` like the real one does.
// It is a POSIX shell script, which Windows cannot execute as a program: these tests are skipped there.
const skip = process.platform === 'win32' && 'the fake adb is a POSIX shell script'
const dir = mkdtempSync(join(tmpdir(), 'scrctl-adb-'))
const log = join(dir, 'calls.log')
const script = join(dir, 'adb')
writeFileSync(
  script,
  `#!/bin/sh
echo "$@" >> "${log}"
if [ "$1" = "disconnect" ]; then
  case "$2" in
    *ghost*) echo "error: no such device '$2'" >&2; exit 1 ;;
    *broken*) echo "error: boom" >&2; exit 1 ;;
    *) echo "disconnected $2"; exit 0 ;;
  esac
fi
exit 0
`
)
chmodSync(script, 0o755)
process.env.ADB_PATH = script

const { runBatch } = await import('../src/main/batch.ts')

const calls = (): string[] => (existsSync(log) ? readFileSync(log, 'utf8').split('\n').filter(Boolean) : [])
const run = (serials: string[]) => runBatch({ serials, action: 'disconnect' }, () => {})

test('disconnect drops wireless transports through adb', { skip }, async () => {
  const result = await run(['192.168.1.8:5555', 'adb-ABC123._adb-tls-connect._tcp'])
  assert.deepEqual(result.failed, [])
  assert.equal(result.succeeded.length, 2)
  assert.deepEqual(calls().sort(), ['disconnect 192.168.1.8:5555', 'disconnect adb-ABC123._adb-tls-connect._tcp'].sort())
})

test('a USB device has nothing to disconnect: success without calling adb', { skip }, async () => {
  const before = calls().length
  const result = await run(['USB0001'])
  assert.deepEqual(result.succeeded, ['USB0001'])
  assert.deepEqual(result.failed, [])
  assert.equal(calls().length, before)
})

test('a device adb no longer knows about counts as disconnected', { skip }, async () => {
  const result = await run(['10.0.0.1:ghost'])
  assert.deepEqual(result.succeeded, ['10.0.0.1:ghost'])
  assert.deepEqual(result.failed, [])
})

test('a real adb failure is reported per device and does not affect the others', { skip }, async () => {
  const result = await run(['10.0.0.2:5555', '10.0.0.3:broken', 'USB0002'])
  assert.deepEqual(result.succeeded.sort(), ['10.0.0.2:5555', 'USB0002'].sort())
  assert.equal(result.failed.length, 1)
  assert.equal(result.failed[0].serial, '10.0.0.3:broken')
  assert.match(result.failed[0].message, /boom/)
  assert.equal(result.total, 3)
})

test('duplicate serials are only disconnected once', { skip }, async () => {
  const before = calls().length
  const result = await run(['10.0.0.9:5555', '10.0.0.9:5555'])
  assert.equal(result.total, 1)
  assert.equal(calls().length - before, 1)
})
