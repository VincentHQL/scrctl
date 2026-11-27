// The "shell v2" protocol of adb: after the service `shell,v2,...:` is accepted, the stream is a sequence of
// packets, each a 1 byte id, a 4 byte little endian length and the payload. It keeps stdout, stderr, the
// exit code and window size changes apart, which a plain `shell:` stream cannot do.

export const SHELL_ID = {
  stdin: 0,
  stdout: 1,
  stderr: 2,
  exit: 3,
  closeStdin: 4,
  windowSize: 5
} as const

export interface ShellPacket {
  id: number
  data: Buffer
}

const HEADER = 5

/** The service string that opens an interactive shell with a pty on the device. */
export const SHELL_SERVICE = 'shell,v2,TERM=xterm-256color,pty:'

export function encodePacket(id: number, data: Buffer | string): Buffer {
  const body = typeof data === 'string' ? Buffer.from(data, 'utf8') : data
  const packet = Buffer.alloc(HEADER + body.length)
  packet.writeUInt8(id, 0)
  packet.writeUInt32LE(body.length, 1)
  body.copy(packet, HEADER)
  return packet
}

/** Terminal size as adbd reads it: `rows x cols , xpixel x ypixel`. */
export function windowSizePacket(cols: number, rows: number): Buffer {
  return encodePacket(SHELL_ID.windowSize, `${rows}x${cols},0x0`)
}

/** Collects bytes from the socket and hands out the complete packets. */
export class ShellPacketParser {
  private buffer: Buffer = Buffer.alloc(0)

  push(chunk: Buffer): ShellPacket[] {
    this.buffer = this.buffer.length ? Buffer.concat([this.buffer, chunk]) : chunk
    const packets: ShellPacket[] = []
    while (this.buffer.length >= HEADER) {
      const length = this.buffer.readUInt32LE(1)
      if (this.buffer.length < HEADER + length) break
      packets.push({ id: this.buffer.readUInt8(0), data: this.buffer.subarray(HEADER, HEADER + length) })
      this.buffer = this.buffer.subarray(HEADER + length)
    }
    return packets
  }
}
