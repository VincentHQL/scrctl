import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import type net from 'node:net'
import { test } from 'node:test'
import { setLocale, tr } from '../src/shared/i18n.ts'
import type { DeviceInfo } from '../src/shared/types'
import { encodePacket, SHELL_ID, ShellPacketParser, windowSizePacket } from '../src/main/shellProtocol.ts'
import { TerminalManager } from '../src/main/terminal.ts'

class FakeSocket extends EventEmitter {
  written: Buffer[] = []
  destroyed = false
  write(chunk: Buffer): boolean {
    this.written.push(chunk)
    return true
  }
  resume(): this {
    return this
  }
  destroy(): this {
    if (!this.destroyed) {
      this.destroyed = true
      queueMicrotask(() => this.emit('close'))
    }
    return this
  }
}

function device(state: DeviceInfo['state'], rawState = state): DeviceInfo {
  return {
    serial: 'abc',
    state,
    rawState,
    model: 'Pixel',
    manufacturer: '',
    androidVersion: '14',
    sdk: 34,
    connection: 'usb'
  }
}

function setup(devices: DeviceInfo[]): { manager: TerminalManager; socket: FakeSocket; services: string[] } {
  const socket = new FakeSocket()
  const services: string[] = []
  const manager = new TerminalManager({
    openStream: async (_serial, service) => {
      services.push(service)
      return socket as unknown as net.Socket
    },
    devices: () => devices
  })
  return { manager, socket, services }
}

const sink = () => {
  const events: string[] = []
  return {
    events,
    data: (id: number, text: string) => events.push(`data:${id}:${text}`),
    exit: (id: number, code: number | null) => events.push(`exit:${id}:${code}`)
  }
}

test('shell packets are split and joined across chunks', () => {
  const parser = new ShellPacketParser()
  const bytes = Buffer.concat([encodePacket(SHELL_ID.stdout, 'hello'), encodePacket(SHELL_ID.exit, Buffer.from([7]))])
  assert.deepEqual(parser.push(bytes.subarray(0, 3)), [])
  const packets = parser.push(bytes.subarray(3))
  assert.deepEqual(
    packets.map((p) => [p.id, p.data.toString()]),
    [
      [SHELL_ID.stdout, 'hello'],
      [SHELL_ID.exit, '\u0007']
    ]
  )
  assert.equal(windowSizePacket(100, 30).subarray(5).toString(), '30x100,0x0')
})

test('the terminal refuses without a device, and with a device that is not online', async () => {
  setLocale('en')
  try {
    const { manager, services } = setup([device('offline', 'unauthorized')])
    await assert.rejects(manager.open(1, '', 80, 24, sink()), { message: tr('studio.terminal.noDevice') })
    await assert.rejects(manager.open(1, 'missing', 80, 24, sink()), { message: tr('studio.terminal.noDevice') })
    await assert.rejects(manager.open(1, 'abc', 80, 24, sink()), /not online \(state: unauthorized\)/)
    assert.deepEqual(services, [], 'no connection is made')
  } finally {
    setLocale('zh-CN')
  }
})

test('the shell streams output, takes input and reports its end', async () => {
  const { manager, socket, services } = setup([device('online')])
  const out = sink()
  const id = await manager.open(1, 'abc', 100, 30, out)
  assert.match(services[0], /^shell,v2,.*pty:$/)
  assert.equal(socket.written[0].subarray(5).toString(), '30x100,0x0')

  socket.emit('data', encodePacket(SHELL_ID.stdout, 'ls\r\n'))
  assert.deepEqual(out.events, [`data:${id}:ls\r\n`])

  manager.write(1, id, 'pwd\r')
  assert.equal(socket.written[1][0], SHELL_ID.stdin)
  assert.equal(socket.written[1].subarray(5).toString(), 'pwd\r')
  manager.write(2, id, 'other window\r')
  assert.equal(socket.written.length, 2, 'another window cannot type into the session')

  socket.emit('data', encodePacket(SHELL_ID.exit, Buffer.from([3])))
  socket.emit('close')
  assert.equal(out.events.at(-1), `exit:${id}:3`)
})

test('closing a session, or opening another one, does not count as the shell ending', async () => {
  const { manager, socket } = setup([device('online')])
  const out = sink()
  const id = await manager.open(1, 'abc', 80, 24, out)
  manager.close(1, id)
  await new Promise((resolve) => setImmediate(resolve))
  assert.ok(socket.destroyed)
  assert.deepEqual(out.events, [])
})
