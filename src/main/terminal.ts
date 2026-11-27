import type net from 'node:net'
import { StringDecoder } from 'node:string_decoder'
import { tr } from '../shared/i18n.ts'
import type { DeviceInfo } from '../shared/types'
import { encodePacket, SHELL_ID, SHELL_SERVICE, ShellPacketParser, windowSizePacket } from './shellProtocol.ts'

export interface TerminalSink {
  data(id: number, text: string): void
  /** The shell ended (the device went away, `exit` was typed ...); `code` is null when it did not say. */
  exit(id: number, code: number | null): void
}

export interface TerminalDeps {
  /** a stream to a device service, see openDeviceStream */
  openStream(serial: string, service: string): Promise<net.Socket>
  devices(): DeviceInfo[]
}

interface Session {
  id: number
  owner: number
  socket: net.Socket
  /** closed from our side: not reported as the shell ending */
  closing: boolean
}

const clampSize = (value: number, fallback: number): number =>
  Number.isFinite(value) ? Math.min(500, Math.max(1, Math.floor(value))) : fallback

/**
 * Interactive `adb shell` sessions for the script editor. Each window (owner) has at most one: choosing another
 * device opens a new session and closes the old one. The shell runs on a pty of the device, so line editing,
 * colours and full screen programs work; the page renders the stream with a terminal emulator.
 */
export class TerminalManager {
  private sessions = new Map<number, Session>()
  /** the newest open() of each owner, so that a slow older one can tell that it lost */
  private latest = new Map<number, number>()
  private seq = 0

  private readonly deps: TerminalDeps

  constructor(deps: TerminalDeps) {
    this.deps = deps
  }

  /** Opens a shell on `serial`. Rejects with a readable message when there is no such online device. */
  async open(owner: number, serial: string, cols: number, rows: number, sink: TerminalSink): Promise<number> {
    this.closeOwner(owner)
    const id = ++this.seq
    this.latest.set(owner, id)

    if (!serial || /[\s\u0000]/.test(serial)) throw new Error(tr('studio.terminal.noDevice'))
    const device = this.deps.devices().find((item) => item.serial === serial)
    if (!device) throw new Error(tr('studio.terminal.noDevice'))
    if (device.state !== 'online') {
      throw new Error(tr('studio.terminal.offline', { device: device.model || serial, state: device.rawState }))
    }

    let socket: net.Socket
    try {
      socket = await this.deps.openStream(serial, SHELL_SERVICE)
    } catch (error) {
      throw new Error(tr('studio.terminal.failed', { reason: error instanceof Error ? error.message : String(error) }))
    }
    if (this.latest.get(owner) !== id) {
      socket.destroy()
      throw new Error(tr('studio.terminal.superseded'))
    }

    const session: Session = { id, owner, socket, closing: false }
    this.sessions.set(id, session)
    const parser = new ShellPacketParser()
    const decoder = new StringDecoder('utf8')
    let exitCode: number | null = null

    socket.on('data', (chunk: Buffer) => {
      for (const packet of parser.push(chunk)) {
        if (packet.id === SHELL_ID.stdout || packet.id === SHELL_ID.stderr) {
          const text = decoder.write(packet.data)
          if (text) sink.data(id, text)
        } else if (packet.id === SHELL_ID.exit && packet.data.length) {
          exitCode = packet.data.readUInt8(0)
        }
      }
    })
    socket.on('error', () => socket.destroy())
    socket.on('close', () => {
      if (this.sessions.get(id) === session) this.sessions.delete(id)
      if (!session.closing) sink.exit(id, exitCode)
    })

    socket.write(windowSizePacket(clampSize(cols, 80), clampSize(rows, 24)))
    socket.resume()
    return id
  }

  private shutdown(session: Session): void {
    session.closing = true
    session.socket.destroy()
  }

  private find(owner: number, id: number): Session | null {
    const session = this.sessions.get(id)
    return session && session.owner === owner ? session : null
  }

  write(owner: number, id: number, data: string): void {
    this.find(owner, id)?.socket.write(encodePacket(SHELL_ID.stdin, data))
  }

  resize(owner: number, id: number, cols: number, rows: number): void {
    this.find(owner, id)?.socket.write(windowSizePacket(clampSize(cols, 80), clampSize(rows, 24)))
  }

  close(owner: number, id: number): void {
    const session = this.find(owner, id)
    if (session) this.shutdown(session)
  }

  /** Closes the session of a window, and makes a still pending open() of it give up. */
  closeOwner(owner: number): void {
    this.latest.delete(owner)
    for (const session of [...this.sessions.values()]) {
      if (session.owner === owner) this.shutdown(session)
    }
  }

  closeAll(): void {
    for (const session of [...this.sessions.values()]) this.shutdown(session)
    this.latest.clear()
  }
}
