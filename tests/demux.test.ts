import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Demuxer } from '../src/main/scrcpy/demux.ts'
import { keycodeMessage, resetVideoMessage, touchMessage } from '../src/main/scrcpy/control.ts'

function header(high: number, low: number, size: number): Buffer {
  const b = Buffer.alloc(12)
  b.writeUInt32BE(high >>> 0, 0)
  b.writeUInt32BE(low, 4)
  b.writeUInt32BE(size, 8)
  return b
}

function handshake(name: string): Buffer {
  const nameField = Buffer.alloc(64)
  nameField.write(name)
  const codec = Buffer.from('h264')
  return Buffer.concat([Buffer.from([0]), nameField, codec])
}

function collect(): { demux: Demuxer; events: unknown[] } {
  const events: unknown[] = []
  const demux = new Demuxer({
    onStarted: (name) => events.push(['started', name]),
    onSession: (w, h) => events.push(['session', w, h]),
    onPacket: (kind, pts, data) => events.push(['packet', kind, pts, [...data]])
  })
  return { demux, events }
}

const stream = (): Buffer =>
  Buffer.concat([
    handshake('Pixel 7'),
    // session: flag in the top bit, then width and height
    header(0x80000000, 360, 640),
    // config packet
    header(0x40000000, 0, 3),
    Buffer.from([1, 2, 3]),
    // key frame, pts = 0x1_0000_0002 (needs the high bits)
    header(0x20000001, 2, 2),
    Buffer.from([9, 8]),
    // delta frame
    header(0x00000000, 66_666, 1),
    Buffer.from([7])
  ])

test('parses handshake, session, config, key and delta packets', () => {
  const { demux, events } = collect()
  demux.push(stream())
  assert.deepEqual(events, [
    ['started', 'Pixel 7'],
    ['session', 360, 640],
    ['packet', 'config', 0, [1, 2, 3]],
    ['packet', 'key', 0x1_0000_0002, [9, 8]],
    ['packet', 'delta', 66_666, [7]]
  ])
})

test('is independent of how the bytes are chunked', () => {
  const whole = collect()
  whole.demux.push(stream())

  const bytewise = collect()
  const data = stream()
  for (let i = 0; i < data.length; i++) bytewise.demux.push(data.subarray(i, i + 1))

  assert.deepEqual(bytewise.events, whole.events)
})

test('serializes control messages like scrcpy expects', () => {
  assert.deepEqual([...resetVideoMessage()], [17])

  const key = keycodeMessage('down', 4)
  assert.equal(key.length, 14)
  assert.equal(key.readUInt8(0), 0)
  assert.equal(key.readInt32BE(2), 4)

  const touch = touchMessage('down', 100, 200, 360, 640)
  assert.equal(touch.length, 32)
  assert.equal(touch.readUInt8(0), 2)
  assert.equal(touch.readInt32BE(10), 100)
  assert.equal(touch.readInt32BE(14), 200)
  assert.equal(touch.readUInt16BE(18), 360)
  assert.equal(touch.readUInt16BE(20), 640)
  assert.equal(touch.readUInt16BE(22), 0xffff)
})
