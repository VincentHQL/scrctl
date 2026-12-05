/**
 * Messages the scrcpy server sends back on the control socket (DeviceMessageWriter.java).
 * Every message starts with a type byte, all numbers are big endian.
 *
 *   0 clipboard     u32 length, text
 *   1 ack clipboard u64 sequence
 *   2 uhid output   u16 id, u16 length, data
 *   3 app list      i32 request, u16 total, u16 offset, u16 count, then per app:
 *                   u8 system, u8 length + package, u16 length + label
 *   4 app icon      i32 request, u8 length + package, u32 length, png
 *   5 app icon end  i32 request
 *   6 time          u64 clientSendUs, u64 deviceTimeUs
 *
 * Types 3 to 5 are the scrctl extension that answers the LIST_APPS control message.
 * Type 6 answers GET_TIME for end-to-end latency clock sync.
 */

export interface AppEntry {
  packageName: string
  label: string
  system: boolean
}

export type DeviceMessage =
  | { type: 'clipboard'; text: string }
  | { type: 'ackClipboard'; sequence: bigint }
  | { type: 'uhidOutput'; id: number; data: Buffer }
  | { type: 'appList'; requestId: number; total: number; offset: number; apps: AppEntry[] }
  | { type: 'appIcon'; requestId: number; packageName: string; png: Buffer }
  | { type: 'appIconEnd'; requestId: number }
  | { type: 'time'; clientSendUs: bigint; deviceTimeUs: bigint }

/** A single message is never bigger than this (the device caps clipboard text at 256 KiB, a PNG icon is a few KiB). */
export const MAX_DEVICE_MESSAGE = 4 * 1024 * 1024

/** thrown inside the parser when the buffer ends in the middle of a message */
class NeedMore extends Error {}

/** thrown for a type or a size that cannot be valid: the stream cannot be followed any further */
class Corrupt extends Error {}

class Cursor {
  pos = 0
  private readonly buf: Buffer

  constructor(buf: Buffer) {
    this.buf = buf
  }

  private take(n: number): number {
    if (n < 0 || n > MAX_DEVICE_MESSAGE) throw new Corrupt(`bad length ${n}`)
    if (this.pos + n > this.buf.length) throw new NeedMore()
    const at = this.pos
    this.pos += n
    return at
  }

  u8(): number {
    return this.buf[this.take(1)]
  }

  u16(): number {
    return this.buf.readUInt16BE(this.take(2))
  }

  u32(): number {
    return this.buf.readUInt32BE(this.take(4))
  }

  i32(): number {
    return this.buf.readInt32BE(this.take(4))
  }

  u64(): bigint {
    return this.buf.readBigUInt64BE(this.take(8))
  }

  bytes(n: number): Buffer {
    const at = this.take(n)
    return this.buf.subarray(at, at + n)
  }

  text(n: number): string {
    return this.bytes(n).toString('utf8')
  }
}

function parseOne(cur: Cursor): DeviceMessage {
  const type = cur.u8()
  switch (type) {
    case 0:
      return { type: 'clipboard', text: cur.text(cur.u32()) }
    case 1:
      return { type: 'ackClipboard', sequence: cur.u64() }
    case 2: {
      const id = cur.u16()
      return { type: 'uhidOutput', id, data: Buffer.from(cur.bytes(cur.u16())) }
    }
    case 3: {
      const requestId = cur.i32()
      const total = cur.u16()
      const offset = cur.u16()
      const count = cur.u16()
      const apps: AppEntry[] = []
      for (let i = 0; i < count; i++) {
        const system = cur.u8() !== 0
        const packageName = cur.text(cur.u8())
        const label = cur.text(cur.u16())
        apps.push({ packageName, label, system })
      }
      return { type: 'appList', requestId, total, offset, apps }
    }
    case 4: {
      const requestId = cur.i32()
      const packageName = cur.text(cur.u8())
      return { type: 'appIcon', requestId, packageName, png: Buffer.from(cur.bytes(cur.u32())) }
    }
    case 5:
      return { type: 'appIconEnd', requestId: cur.i32() }
    case 6:
      return { type: 'time', clientSendUs: cur.u64(), deviceTimeUs: cur.u64() }
    default:
      throw new Corrupt(`unknown device message type ${type}`)
  }
}

/**
 * Cuts the byte stream of the control socket into messages. A message may arrive in several
 * chunks and a chunk may hold several messages. After a type it does not know the rest of the
 * stream cannot be told apart from data, so what is buffered is dropped and `onCorrupt` is called.
 */
export class DeviceMessageParser {
  private rest: Buffer = Buffer.alloc(0)
  private readonly onMessage: (message: DeviceMessage) => void
  private readonly onCorrupt?: (reason: string) => void

  constructor(onMessage: (message: DeviceMessage) => void, onCorrupt?: (reason: string) => void) {
    this.onMessage = onMessage
    this.onCorrupt = onCorrupt
  }

  push(chunk: Buffer): void {
    this.rest = this.rest.length ? Buffer.concat([this.rest, chunk]) : chunk
    while (this.rest.length) {
      const cur = new Cursor(this.rest)
      let message: DeviceMessage
      try {
        message = parseOne(cur)
      } catch (error) {
        if (error instanceof NeedMore) return
        this.rest = Buffer.alloc(0)
        this.onCorrupt?.(error instanceof Error ? error.message : String(error))
        return
      }
      this.rest = this.rest.subarray(cur.pos)
      this.onMessage(message)
    }
  }
}
