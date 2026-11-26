import type { PacketKind } from '../../shared/types'

const DEVICE_NAME_LENGTH = 64
const CODEC_ID_LENGTH = 4
const PACKET_HEADER_LENGTH = 12

const FLAG_SESSION = 0x80000000
const FLAG_CONFIG = 0x40000000
const FLAG_KEY_FRAME = 0x20000000
const PTS_HIGH_MASK = 0x1fffffff

export interface DemuxCallbacks {
  /** device name, sent once after the dummy byte */
  onStarted(name: string): void
  /** session metadata: the video size at start and after every rotation / resize */
  onSession(width: number, height: number): void
  onPacket(kind: PacketKind, pts: number, data: Buffer): void
}

/**
 * Parser for the scrcpy video socket (forward tunnel, scrcpy 4.x server):
 *
 *   dummy byte | device name (64) | codec id (4) | packet*
 *
 * Every packet has a 12 byte header. Normal packets: pts+flags (8, big endian, bit 63 session,
 * bit 62 config, bit 61 key frame) and the payload size (4). Session packets carry the new video
 * width (4) and height (4) in place of pts and size.
 */
export class Demuxer {
  private phase: 'dummy' | 'meta' | 'packet' = 'dummy'
  private buffer: Buffer = Buffer.alloc(0)

  private readonly cb: DemuxCallbacks

  constructor(cb: DemuxCallbacks) {
    this.cb = cb
  }

  push(chunk: Buffer): void {
    this.buffer = this.buffer.length ? Buffer.concat([this.buffer, chunk]) : chunk
    for (;;) {
      if (this.phase === 'dummy') {
        if (this.buffer.length < 1) return
        this.buffer = this.buffer.subarray(1)
        this.phase = 'meta'
      }
      if (this.phase === 'meta') {
        const need = DEVICE_NAME_LENGTH + CODEC_ID_LENGTH
        if (this.buffer.length < need) return
        const name = this.buffer.toString('utf8', 0, DEVICE_NAME_LENGTH).replace(/\0[\s\S]*$/, '')
        this.buffer = this.buffer.subarray(need)
        this.phase = 'packet'
        this.cb.onStarted(name)
      }
      if (this.buffer.length < PACKET_HEADER_LENGTH) return

      const high = this.buffer.readUInt32BE(0)
      if (high & FLAG_SESSION) {
        const width = this.buffer.readUInt32BE(4)
        const height = this.buffer.readUInt32BE(8)
        this.buffer = this.buffer.subarray(PACKET_HEADER_LENGTH)
        this.cb.onSession(width, height)
        continue
      }

      const size = this.buffer.readUInt32BE(8)
      if (this.buffer.length < PACKET_HEADER_LENGTH + size) return
      const low = this.buffer.readUInt32BE(4)
      const pts = (high & PTS_HIGH_MASK) * 0x100000000 + low
      // copy: the receive buffer is replaced by the next concat
      const data = Buffer.from(this.buffer.subarray(PACKET_HEADER_LENGTH, PACKET_HEADER_LENGTH + size))
      this.buffer = this.buffer.subarray(PACKET_HEADER_LENGTH + size)

      const kind: PacketKind = high & FLAG_CONFIG ? 'config' : high & FLAG_KEY_FRAME ? 'key' : 'delta'
      this.cb.onPacket(kind, pts, data)
    }
  }
}
