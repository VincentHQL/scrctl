import './helpers/register.mjs'
import assert from 'node:assert/strict'
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import net from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { adbServerArgs, effectiveServer, formatServerAddress, isLocalHost, parseAdbConfig } from '../src/shared/adb.ts'

// A fake `adb` that records its arguments, so the -H / -P prefix can be checked.
// It is a POSIX shell script, which Windows cannot execute as a program: the tests that run it are skipped there.
const needsShell = process.platform === 'win32' && 'the fake adb is a POSIX shell script'
const dir = mkdtempSync(join(tmpdir(), 'scrctl-adb-server-'))
const log = join(dir, 'calls.log')
const script = join(dir, 'adb')
writeFileSync(script, `#!/bin/sh\necho "$@" >> "${log}"\nif [ "$1" = "version" ]; then echo "Android Debug Bridge version 1.0.41"; fi\nexit 0\n`)
chmodSync(script, 0o755)
process.env.ADB_PATH = script
delete process.env.ANDROID_ADB_SERVER_ADDRESS
delete process.env.ANDROID_ADB_SERVER_PORT

const adb = await import('../src/main/adb.ts')

/** An adb server that answers just enough of the smart socket protocol. */
function fakeServer(): Promise<{ port: number; close(): void }> {
  const frame = (text: string): string => text.length.toString(16).padStart(4, '0') + text
  const server = net.createServer((socket) => {
    let buffer = ''
    socket.on('error', () => undefined)
    socket.on('data', (chunk) => {
      buffer += chunk.toString('utf8')
      for (;;) {
        if (buffer.length < 4) return
        const length = parseInt(buffer.slice(0, 4), 16)
        if (buffer.length < 4 + length) return
        const request = buffer.slice(4, 4 + length)
        buffer = buffer.slice(4 + length)
        if (request === 'host:version') socket.end('OKAY' + frame('0029'))
        else if (request === 'host:devices') socket.end('OKAY' + frame('emulator-5554\tdevice\n'))
        else if (request === 'host:transport:ghost') socket.end('FAIL' + frame("device 'ghost' not found"))
        else if (request.startsWith('host:transport:')) socket.write('OKAY')
        // the first bytes of the device stream arrive in the same packet as the OKAY
        else if (request.startsWith('localabstract:')) socket.write('OKAYhello')
        else socket.end('FAIL' + frame('unknown host service'))
      }
    })
  })
  return new Promise((resolve) =>
    server.listen(0, '127.0.0.1', () =>
      resolve({ port: (server.address() as net.AddressInfo).port, close: () => server.close() })
    )
  )
}

test('parseAdbConfig accepts hosts and ports and refuses anything that could be an option', () => {
  assert.deepEqual(parseAdbConfig({ path: '', host: '', port: 0 }), { config: { path: '', host: '', port: 0 } })
  assert.deepEqual(parseAdbConfig({ host: ' 192.168.1.10 ', port: '5038' }), {
    config: { path: '', host: '192.168.1.10', port: 5038 }
  })
  assert.deepEqual(parseAdbConfig({ host: 'build-box.local', port: '' }), {
    config: { path: '', host: 'build-box.local', port: 0 }
  })
  assert.deepEqual(parseAdbConfig({ host: 'fe80::1' }), { config: { path: '', host: 'fe80::1', port: 0 } })
  for (const host of ['-H', '--version', 'a b', 'a;b', '$(x)', 'a/b']) {
    assert.deepEqual(parseAdbConfig({ host }), { error: 'invalidHost' }, host)
  }
  for (const port of ['0x10', 'abc', '70000', '-1', '1.5', 65536]) {
    assert.deepEqual(parseAdbConfig({ port }), { error: 'invalidPort' }, String(port))
  }
  assert.deepEqual(parseAdbConfig('nonsense'), { config: { path: '', host: '', port: 0 } })
})

test('the server defaults follow the adb environment variables, like the adb client', () => {
  const none = { path: '', host: '', port: 0 }
  assert.deepEqual(effectiveServer(none, {}), { host: '127.0.0.1', port: 5037, local: true })
  assert.deepEqual(effectiveServer(none, { ANDROID_ADB_SERVER_PORT: '5038' }), { host: '127.0.0.1', port: 5038, local: true })
  assert.deepEqual(effectiveServer(none, { ANDROID_ADB_SERVER_ADDRESS: '10.0.0.2' }), { host: '10.0.0.2', port: 5037, local: false })
  // what is set in the settings wins over the environment
  assert.deepEqual(
    effectiveServer({ path: '', host: 'localhost', port: 6000 }, { ANDROID_ADB_SERVER_ADDRESS: '10.0.0.2', ANDROID_ADB_SERVER_PORT: '5038' }),
    { host: 'localhost', port: 6000, local: true }
  )
  assert.ok(isLocalHost('127.0.0.5') && isLocalHost('LOCALHOST') && isLocalHost('::1'))
  assert.ok(!isLocalHost('192.168.1.2') && !isLocalHost('example.com'))
})

test('only what is set becomes -H / -P', () => {
  assert.deepEqual(adbServerArgs({ path: '', host: '', port: 0 }), [])
  assert.deepEqual(adbServerArgs({ path: '', host: '10.0.0.2', port: 0 }), ['-H', '10.0.0.2'])
  assert.deepEqual(adbServerArgs({ path: '', host: '', port: 5038 }), ['-P', '5038'])
  assert.deepEqual(adbServerArgs({ path: '', host: 'h', port: 1 }), ['-H', 'h', '-P', '1'])
  assert.equal(formatServerAddress({ host: '10.0.0.2', port: 5037 }), '10.0.0.2:5037')
  assert.equal(formatServerAddress({ host: '::1', port: 5037 }), '[::1]:5037')
})

test('settings are validated, saved, reloaded and announced once per change', async () => {
  const file = join(dir, 'adb.json')
  adb.initAdbConfig(file)
  let changes = 0
  const off = adb.onAdbConfigChange(() => changes++)

  assert.deepEqual(adb.setAdbConfig({ host: '--x' }), { ok: false, error: 'invalidHost' })
  assert.deepEqual(adb.setAdbConfig({ port: 99999 }), { ok: false, error: 'invalidPort' })
  assert.deepEqual(adb.setAdbConfig({ path: join(dir, 'missing-adb') }), { ok: false, error: 'invalidPath' })
  assert.deepEqual(adb.setAdbConfig({ path: dir }), { ok: false, error: 'invalidPath' }, 'a folder is not an executable')
  assert.equal(changes, 0)

  const first = adb.setAdbConfig({ host: '10.1.2.3', port: 5099 })
  assert.ok(first.ok)
  if (first.ok) assert.deepEqual([first.info.host, first.info.port, first.info.local], ['10.1.2.3', 5099, false])
  assert.equal(changes, 1)
  assert.ok(adb.setAdbConfig({ host: '10.1.2.3', port: 5099 }).ok)
  assert.equal(changes, 1, 'saving the same settings again does not reconnect')

  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), { path: '', host: '10.1.2.3', port: 5099 })
  adb.initAdbConfig(null)
  adb.initAdbConfig(file)
  assert.deepEqual(adb.getAdbConfig(), { path: '', host: '10.1.2.3', port: 5099 })

  const custom = adb.setAdbConfig({ path: script })
  assert.ok(custom.ok)
  if (custom.ok) assert.deepEqual([custom.info.path, custom.info.source], [script, 'custom'])
  off()
  adb.setAdbConfig({})
})

test('runAdb puts -H and -P in front of every command', { skip: needsShell }, async () => {
  adb.setAdbConfig({ host: '10.1.2.3', port: 5099 })
  await adb.runAdb(['-s', 'abc', 'shell', 'true'])
  adb.setAdbConfig({})
  await adb.runAdb(['devices'])
  const calls = readFileSync(log, 'utf8').trim().split('\n')
  assert.ok(calls.includes('-H 10.1.2.3 -P 5099 -s abc shell true'), calls.join(' / '))
  assert.equal(calls.at(-1), 'devices', 'without settings the arguments are untouched')
})

test('testAdbServer reports the server and the client, and why a server cannot be reached', { skip: needsShell }, async () => {
  const server = await fakeServer()
  try {
    adb.setAdbConfig({ host: '127.0.0.1', port: server.port })
    const ok = await adb.testAdbServer()
    assert.equal(ok.ok, true)
    assert.equal(ok.protocol, 41)
    assert.equal(ok.devices, 1)
    assert.equal(ok.adbVersion, 'Android Debug Bridge version 1.0.41')
    assert.equal(ok.adbSource, 'env')
    // a config under test does not have to be the saved one
    const other = await adb.testAdbServer({ path: '', host: '127.0.0.1', port: server.port })
    assert.equal(other.ok, true)
  } finally {
    server.close()
  }
  // the port is free again: nobody answers
  const refused = await adb.testAdbServer({ path: '', host: '127.0.0.1', port: server.port })
  assert.equal(refused.ok, false)
  assert.equal(refused.error, 'ECONNREFUSED')
  assert.equal(await adb.adbServerReachable(), false)
  adb.setAdbConfig({})
})

test('openDeviceStream reaches a device socket through the server, and keeps the bytes that came with the OKAY', async () => {
  const server = await fakeServer()
  try {
    adb.setAdbConfig({ host: '127.0.0.1', port: server.port })
    const socket = await adb.openDeviceStream('emulator-5554', 'localabstract:scrcpy_00000001')
    const first = await new Promise<string>((resolve) => {
      socket.once('data', (chunk: Buffer) => resolve(chunk.toString()))
      socket.resume()
    })
    assert.equal(first, 'hello')
    socket.destroy()
    await assert.rejects(adb.openDeviceStream('ghost', 'localabstract:x'), /device 'ghost' not found/)
  } finally {
    server.close()
    adb.setAdbConfig({})
  }
})
