import assert from 'node:assert/strict'
import { test } from 'node:test'
import { getTimeMessage, listAppsMessage, startAppMessage } from '../src/main/scrcpy/control.ts'
import { DeviceMessageParser, type DeviceMessage } from '../src/main/scrcpy/deviceMessages.ts'

/** the bytes DeviceMessageWriter.java writes, built the same way */
function appList(requestId: number, total: number, offset: number, apps: { pkg: string; label: string; system?: boolean }[]): Buffer {
  const parts: Buffer[] = []
  const head = Buffer.alloc(11)
  head.writeUInt8(3, 0)
  head.writeInt32BE(requestId, 1)
  head.writeUInt16BE(total, 5)
  head.writeUInt16BE(offset, 7)
  head.writeUInt16BE(apps.length, 9)
  parts.push(head)
  for (const app of apps) {
    const pkg = Buffer.from(app.pkg)
    const label = Buffer.from(app.label)
    parts.push(Buffer.from([app.system ? 1 : 0, pkg.length]), pkg)
    const len = Buffer.alloc(2)
    len.writeUInt16BE(label.length)
    parts.push(len, label)
  }
  return Buffer.concat(parts)
}

function appIcon(requestId: number, pkg: string, png: Buffer): Buffer {
  const head = Buffer.alloc(5)
  head.writeUInt8(4, 0)
  head.writeInt32BE(requestId, 1)
  const len = Buffer.alloc(4)
  len.writeUInt32BE(png.length)
  return Buffer.concat([head, Buffer.from([Buffer.byteLength(pkg)]), Buffer.from(pkg), len, png])
}

function iconEnd(requestId: number): Buffer {
  const b = Buffer.alloc(5)
  b.writeUInt8(5, 0)
  b.writeInt32BE(requestId, 1)
  return b
}

function clipboard(text: string): Buffer {
  const body = Buffer.from(text)
  const head = Buffer.alloc(5)
  head.writeUInt8(0, 0)
  head.writeUInt32BE(body.length, 1)
  return Buffer.concat([head, body])
}

function collect(): { parser: DeviceMessageParser; messages: DeviceMessage[]; corrupt: string[] } {
  const messages: DeviceMessage[] = []
  const corrupt: string[] = []
  const parser = new DeviceMessageParser((m) => messages.push(m), (reason) => corrupt.push(reason))
  return { parser, messages, corrupt }
}

test('several messages in one chunk are all delivered', () => {
  const { parser, messages } = collect()
  parser.push(
    Buffer.concat([
      clipboard('hi'),
      appList(7, 2, 0, [
        { pkg: 'com.a', label: 'Alpha' },
        { pkg: 'com.android.b', label: '计算器', system: true }
      ]),
      iconEnd(7)
    ])
  )
  assert.deepEqual(messages, [
    { type: 'clipboard', text: 'hi' },
    {
      type: 'appList',
      requestId: 7,
      total: 2,
      offset: 0,
      apps: [
        { packageName: 'com.a', label: 'Alpha', system: false },
        { packageName: 'com.android.b', label: '计算器', system: true }
      ]
    },
    { type: 'appIconEnd', requestId: 7 }
  ])
})

test('a message split over many chunks is delivered once, whole', () => {
  const { parser, messages } = collect()
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4])
  const bytes = Buffer.concat([appIcon(3, 'com.demo.app', png), iconEnd(3)])
  for (let i = 0; i < bytes.length; i++) parser.push(bytes.subarray(i, i + 1))
  assert.equal(messages.length, 2)
  const icon = messages[0]
  assert.equal(icon.type, 'appIcon')
  if (icon.type === 'appIcon') {
    assert.equal(icon.packageName, 'com.demo.app')
    assert.deepEqual([...icon.png], [...png])
  }
  assert.deepEqual(messages[1], { type: 'appIconEnd', requestId: 3 })
})

test('an icon that could not be drawn has an empty png', () => {
  const { parser, messages } = collect()
  parser.push(appIcon(1, 'com.x', Buffer.alloc(0)))
  assert.equal(messages.length, 1)
  assert.equal(messages[0].type === 'appIcon' && messages[0].png.length, 0)
})

test('ack and uhid messages are skipped over correctly', () => {
  const { parser, messages } = collect()
  const ack = Buffer.alloc(9)
  ack.writeUInt8(1, 0)
  ack.writeBigUInt64BE(42n, 1)
  const uhid = Buffer.concat([Buffer.from([2, 0, 5, 0, 3]), Buffer.from([9, 8, 7])])
  parser.push(Buffer.concat([ack, uhid, iconEnd(9)]))
  assert.deepEqual(
    messages.map((m) => m.type),
    ['ackClipboard', 'uhidOutput', 'appIconEnd']
  )
})

test('an unknown type drops the buffer and reports it, later messages still parse', () => {
  const { parser, messages, corrupt } = collect()
  parser.push(Buffer.from([99, 1, 2, 3]))
  assert.equal(corrupt.length, 1)
  assert.equal(messages.length, 0)
  parser.push(iconEnd(5))
  assert.deepEqual(messages, [{ type: 'appIconEnd', requestId: 5 }])
})

test('an impossible length is corrupt instead of waiting for gigabytes', () => {
  const { parser, corrupt } = collect()
  const head = Buffer.alloc(5)
  head.writeUInt8(0, 0)
  head.writeUInt32BE(0xffffffff, 1)
  parser.push(head)
  assert.equal(corrupt.length, 1)
})

test('LIST_APPS is type 23: request id, flags, offset, limit, query', () => {
  const msg = listAppsMessage({
    requestId: 258,
    includeSystem: true,
    refresh: false,
    withIcons: true,
    offset: 30,
    limit: 30,
    query: '相机'
  })
  assert.equal(msg[0], 23)
  assert.equal(msg.readInt32BE(1), 258)
  assert.equal(msg[5], 1 | 4)
  assert.equal(msg.readUInt16BE(6), 30)
  assert.equal(msg.readUInt16BE(8), 30)
  assert.equal(msg[10], Buffer.byteLength('相机'))
  assert.equal(msg.subarray(11).toString('utf8'), '相机')
})

test('a long search text is cut on a character boundary', () => {
  const msg = listAppsMessage({
    requestId: 1,
    includeSystem: false,
    refresh: true,
    withIcons: false,
    offset: 0,
    limit: 30,
    query: '相'.repeat(200)
  })
  const len = msg[10]
  assert.ok(len <= 255 && len % 3 === 0)
  assert.equal(msg.length, 11 + len)
  assert.ok(!msg.subarray(11).toString('utf8').includes('\ufffd'))
})

test('START_APP is type 16 with a length prefixed package name', () => {
  const msg = startAppMessage('com.android.settings')
  assert.deepEqual([...msg.subarray(0, 2)], [16, 'com.android.settings'.length])
  assert.equal(msg.subarray(2).toString(), 'com.android.settings')
})

test('GET_TIME is type 24 with a u64 client send timestamp', () => {
  const msg = getTimeMessage(0x1122334455667788n)
  assert.equal(msg[0], 24)
  assert.equal(msg.readBigUInt64BE(1), 0x1122334455667788n)
})

test('TIME device message carries echoed client time and device time', () => {
  const { parser, messages } = collect()
  const buf = Buffer.alloc(17)
  buf.writeUInt8(6, 0)
  buf.writeBigUInt64BE(1000n, 1)
  buf.writeBigUInt64BE(9000n, 9)
  parser.push(buf)
  assert.deepEqual(messages, [{ type: 'time', clientSendUs: 1000n, deviceTimeUs: 9000n }])
})
