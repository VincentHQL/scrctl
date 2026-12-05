import type { ChildProcess } from 'node:child_process'
import { randomInt } from 'node:crypto'
import net from 'node:net'
import { sanitizeStreamOptions, serverArgs, type StreamOptions } from '../../shared/stream'
import type { ControlEvent, PacketKind, StreamProfile } from '../../shared/types'
import { adbServer, openDeviceStream, runAdb, spawnAdb } from '../adb'
import {
  KEYCODES,
  displayPowerMessage,
  getTimeMessage,
  keycodeMessage,
  listAppsMessage,
  resetVideoMessage,
  startAppMessage,
  textMessage,
  touchMessage,
  type ListAppsRequest
} from './control'
import { SERVER_VERSION, serverFile } from './binary'
import { Demuxer } from './demux'
import { DeviceMessageParser, type DeviceMessage } from './deviceMessages'

export interface SessionCallbacks {
  onPacket(kind: PacketKind, pts: number, data: Buffer): void
  onStarted(name: string): void
  onSession(width: number, height: number): void
  onStopped(reason?: string): void
  /** the control socket delivered a message (app pages and icons; clipboard messages are not used) */
  onDeviceMessage?(message: DeviceMessage): void
  /** NTP-style offset: deviceTimeUs ≈ clientWallUs + offsetUs */
  onClockOffset?(offsetUs: number): void
}

/** How often to refresh the device↔client clock offset for latency. */
const CLOCK_PING_INTERVAL_MS = 1000

/** Wall-clock microseconds (same domain as renderer Date.now()*1000). */
function wallUs(): bigint {
  return BigInt(Date.now()) * 1000n
}

/** Raw sockets for phone relay: Desktop does not demux; phone speaks scrcpy. */
export interface RelaySockets {
  video: net.Socket
  control: net.Socket
  /** Bytes already read from the video socket (includes dummy); write to the phone before piping. */
  videoHead: Buffer
}

export type SessionMode = 'demux' | 'relay'

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer()
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address() as net.AddressInfo
      server.close(() => resolve(port))
    })
  })
}

/** A reset restarts the encoder: requests closer together than this are ignored. */
const KEY_FRAME_REQUEST_MIN_MS = 500

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

/**
 * One scrcpy video (+control) connection to a device:
 * push server -> adb forward -> start server -> connect -> demux packets
 * (or relay mode: hand raw sockets to a phone companion).
 */
export class StreamSession {
  readonly scid = randomInt(1, 0x7fffffff)
  bytesIn = 0
  bytesOut = 0
  screenWidth = 0
  screenHeight = 0

  private readonly remotePath = `/data/local/tmp/scrctl-${this.scid.toString(16)}.jar`
  private stopped = false
  private started = false
  private localPort = 0
  /** the abstract socket of the scrcpy server on the device */
  private socketName = ''
  /** the adb server is on another machine: `adb forward` would open the port there, so the device socket is reached through the server instead */
  private remote = false
  private server: ChildProcess | null = null
  private serverLog = ''
  private video: net.Socket | null = null
  private control: net.Socket | null = null
  private videoHead: Buffer | null = null
  private visible = true
  private lastKeyFrameRequest = 0
  private config: Buffer | null = null
  private readonly mode: SessionMode
  private readonly demuxer: Demuxer | null
  private clockTimer: ReturnType<typeof setInterval> | null = null

  readonly options: StreamOptions

  constructor(
    readonly serial: string,
    readonly profile: StreamProfile,
    private readonly cb: SessionCallbacks,
    options?: Partial<StreamOptions> & { mode?: SessionMode }
  ) {
    this.mode = options?.mode ?? 'demux'
    this.options = sanitizeStreamOptions(profile, options)
    this.demuxer =
      this.mode === 'demux'
        ? new Demuxer({
            onStarted: (name) => this.cb.onStarted(name),
            onSession: (width, height) => {
              this.screenWidth = width
              this.screenHeight = height
              this.cb.onSession(width, height)
            },
            onPacket: (kind, pts, data) => {
              if (kind === 'config') this.config = data
              if (this.visible) this.cb.onPacket(kind, pts, data)
            }
          })
        : null
  }

  get isRelay(): boolean {
    return this.mode === 'relay'
  }

  get isStopped(): boolean {
    return this.stopped
  }

  get canControl(): boolean {
    if (this.mode === 'relay') return false
    return !!this.control && !this.control.destroyed && this.screenWidth > 0
  }

  async start(): Promise<void> {
    if (this.stopped) throw new Error('stopped')
    // The server deletes its own jar once it is running, so every session pushes its own copy.
    const push = await runAdb(['-s', this.serial, 'push', serverFile(), this.remotePath], 60_000)
    if (push.code !== 0) throw new Error(`could not push scrcpy-server: ${push.stderr.trim()}`)
    if (this.stopped) throw new Error('stopped')

    this.socketName = `scrcpy_${this.scid.toString(16).padStart(8, '0')}`
    this.remote = !adbServer().local
    if (!this.remote) {
      this.localPort = await freePort()
      const forward = await runAdb([
        '-s',
        this.serial,
        'forward',
        `tcp:${this.localPort}`,
        `localabstract:${this.socketName}`
      ])
      if (forward.code !== 0) throw new Error(`adb forward failed: ${forward.stderr.trim()}`)
    }

    this.startServer()
    try {
      await this.connectVideo()
      await this.connectControl()
    } catch (error) {
      this.stop()
      throw error
    }
    this.started = true
    if (this.mode === 'demux' && this.options.screenOff) this.sendControl(displayPowerMessage(false))
    if (this.mode === 'demux' && this.profile === 'full') this.startClockSync()
    // the tunnel is not needed anymore once both sockets are connected
    if (this.localPort) void runAdb(['-s', this.serial, 'forward', '--remove', `tcp:${this.localPort}`])
  }

  /**
   * Hand off raw sockets to the companion pipe. Only valid in relay mode after start().
   * The session keeps the device server process; callers must destroy the sockets when done
   * (or call stop()), which tears the session down.
   */
  takeRelaySockets(): RelaySockets {
    if (this.mode !== 'relay' || !this.started || !this.video || !this.control || !this.videoHead) {
      throw new Error('relay sockets unavailable')
    }
    const video = this.video
    const control = this.control
    const videoHead = this.videoHead
    this.videoHead = null
    video.removeAllListeners('data')
    video.removeAllListeners('close')
    video.removeAllListeners('error')
    control.removeAllListeners('data')
    control.removeAllListeners('close')
    control.removeAllListeners('error')
    video.on('error', () => video.destroy())
    control.on('error', () => control.destroy())
    video.on('close', () => this.stop('video closed'))
    control.on('close', () => this.stop('control closed'))
    return { video, control, videoHead }
  }

  stop(reason?: string): void {
    if (this.stopped) return
    this.stopped = true
    this.stopClockSync()
    this.video?.destroy()
    this.control?.destroy()
    this.server?.kill()
    if (this.localPort && !this.started) {
      void runAdb(['-s', this.serial, 'forward', '--remove', `tcp:${this.localPort}`])
    }
    // normally already deleted by the server; this covers sessions that never got to run it
    void runAdb(['-s', this.serial, 'shell', 'rm', '-f', this.remotePath])
    this.cb.onStopped(reason)
  }

  /** Hidden streams are not forwarded; becoming visible again asks the device for a fresh key frame. */
  setVisible(visible: boolean): void {
    if (this.visible === visible) return
    this.visible = visible
    if (visible) {
      if (this.config) this.cb.onPacket('config', 0, this.config)
      this.sendControl(resetVideoMessage())
    }
  }

  /**
   * The decoder of the window lost the picture: the device restarts the video and sends a config packet and
   * a key frame now, instead of at the next regular key frame (every 10 s).
   */
  requestKeyFrame(): void {
    const now = Date.now()
    if (now - this.lastKeyFrameRequest < KEY_FRAME_REQUEST_MIN_MS) return
    this.lastKeyFrameRequest = now
    this.sendControl(resetVideoMessage())
  }

  sendEvent(event: ControlEvent): boolean {
    if (!this.control || this.control.destroyed || !this.screenWidth || !this.screenHeight) return false
    const w = this.screenWidth
    const h = this.screenHeight
    switch (event.type) {
      case 'touch':
        this.sendControl(
          touchMessage(event.action, event.x * w, event.y * h, w, h, event.pointerId ?? -1)
        )
        return true
      case 'key':
        this.sendControl(keycodeMessage('down', KEYCODES[event.key]))
        this.sendControl(keycodeMessage('up', KEYCODES[event.key]))
        return true
      case 'text':
        this.sendControl(textMessage(event.text))
        return true
      case 'swipe':
        void this.swipe(event)
        return true
      case 'startApp':
        this.sendControl(startAppMessage(event.name))
        return true
    }
  }

  /** Asks the device for one page of its apps; the answer arrives through `onDeviceMessage`. */
  requestApps(req: ListAppsRequest): boolean {
    if (!this.canControl) return false
    this.sendControl(listAppsMessage(req))
    return true
  }

  private async swipe(event: Extract<ControlEvent, { type: 'swipe' }>): Promise<void> {
    const w = this.screenWidth
    const h = this.screenHeight
    const steps = 10
    const duration = event.durationMs ?? 250
    this.sendControl(touchMessage('down', event.x1 * w, event.y1 * h, w, h))
    for (let i = 1; i < steps; i++) {
      await sleep(duration / steps)
      const x = event.x1 + ((event.x2 - event.x1) * i) / steps
      const y = event.y1 + ((event.y2 - event.y1) * i) / steps
      this.sendControl(touchMessage('move', x * w, y * h, w, h))
    }
    this.sendControl(touchMessage('up', event.x2 * w, event.y2 * h, w, h))
  }

  private sendControl(message: Buffer): void {
    if (!this.control || this.control.destroyed) return
    this.bytesOut += message.length
    this.control.write(message)
  }

  private startServer(): void {
    const args = [
      '-s',
      this.serial,
      'shell',
      `CLASSPATH=${this.remotePath}`,
      'app_process',
      '/',
      'com.genymobile.scrcpy.Server',
      SERVER_VERSION,
      `scid=${this.scid.toString(16).padStart(8, '0')}`,
      ...serverArgs(this.options),
      'tunnel_forward=true',
      'audio=false'
    ]
    const server = spawnAdb(args)
    this.server = server
    const collect = (chunk: Buffer): void => {
      this.serverLog = (this.serverLog + chunk.toString('utf8')).slice(-2000)
    }
    server.stdout?.on('data', collect)
    server.stderr?.on('data', collect)
    server.on('exit', () => {
      if (!this.started) return // connectVideo reports the failure with the server log
      this.stop('server exited')
    })
  }

  /** The tunnel accepts connections before the server listens, so connect until the dummy byte shows up. */
  private async connectVideo(): Promise<void> {
    const deadline = Date.now() + 10_000
    let lastError = 'timeout'
    while (Date.now() < deadline && !this.stopped) {
      if (this.server && this.server.exitCode !== null) {
        throw new Error(`scrcpy server exited: ${this.serverLog.trim().split('\n').slice(-6).join(' | ')}`)
      }
      try {
        const { socket, first } = await this.tryConnect()
        if (this.stopped) {
          socket.destroy()
          return
        }
        this.video = socket
        socket.on('close', () => this.stop('video closed'))
        socket.on('error', () => socket.destroy())
        if (this.mode === 'relay') {
          this.videoHead = first
          this.bytesIn += first.length
          return
        }
        socket.on('data', (chunk: Buffer) => this.onVideoData(chunk))
        this.onVideoData(first)
        socket.resume()
        return
      } catch (error) {
        lastError = (error as Error).message
        await sleep(150)
      }
    }
    throw new Error(`could not connect to the scrcpy server (${lastError})`)
  }

  /** A new connection to the scrcpy server of the device: the forwarded local port, or a stream through a remote adb server. */
  private dial(): Promise<net.Socket> {
    if (this.remote) return openDeviceStream(this.serial, `localabstract:${this.socketName}`)
    return new Promise((resolve, reject) => {
      const socket = net.connect(this.localPort, '127.0.0.1')
      socket.once('error', reject)
      socket.once('connect', () => {
        socket.removeListener('error', reject)
        resolve(socket)
      })
    })
  }

  private async tryConnect(): Promise<{ socket: net.Socket; first: Buffer }> {
    const socket = await this.dial()
    return new Promise((resolve, reject) => {
      const fail = (message: string): void => {
        socket.destroy()
        reject(new Error(message))
      }
      const timer = setTimeout(() => fail('no dummy byte'), 1500)
      socket.once('error', (e) => {
        clearTimeout(timer)
        fail(e.message)
      })
      socket.once('close', () => {
        clearTimeout(timer)
        fail('closed')
      })
      socket.once('data', (first: Buffer) => {
        clearTimeout(timer)
        // pause immediately so no packets are dropped before demux or relay pipe attaches
        socket.pause()
        socket.removeAllListeners('error')
        socket.removeAllListeners('close')
        resolve({ socket, first })
      })
      // a stream through a remote adb server arrives paused
      socket.resume()
    })
  }

  private async connectControl(): Promise<void> {
    const socket = await this.dial()
    if (this.stopped) {
      socket.destroy()
      return
    }
    socket.on('error', () => socket.destroy())
    if (this.mode === 'relay') {
      socket.pause()
      this.control = socket
      return
    }
    // device messages: clipboard ones are not used, app pages and icons go to the callback
    const parser = new DeviceMessageParser(
      (message) => this.onDeviceMessage(message),
      (reason) => console.warn(`[scrcpy ${this.serial}] control socket: ${reason}`)
    )
    socket.on('data', (chunk: Buffer) => parser.push(chunk))
    socket.resume()
    this.control = socket
  }

  private onDeviceMessage(message: DeviceMessage): void {
    if (message.type === 'time') {
      const t2 = wallUs()
      const mid = (message.clientSendUs + t2) / 2n
      const offsetUs = Number(message.deviceTimeUs - mid)
      this.cb.onClockOffset?.(offsetUs)
      return
    }
    this.cb.onDeviceMessage?.(message)
  }

  private startClockSync(): void {
    this.stopClockSync()
    const ping = (): void => {
      if (!this.control || this.control.destroyed) return
      this.sendControl(getTimeMessage(wallUs()))
    }
    ping()
    this.clockTimer = setInterval(ping, CLOCK_PING_INTERVAL_MS)
  }

  private stopClockSync(): void {
    if (this.clockTimer) {
      clearInterval(this.clockTimer)
      this.clockTimer = null
    }
  }

  private onVideoData(chunk: Buffer): void {
    this.bytesIn += chunk.length
    this.demuxer?.push(chunk)
  }
}
