import { randomBytes } from 'node:crypto'
import { appendFileSync } from 'node:fs'
import net from 'node:net'
import {
  COMPANION_INVITE_TTL_MS,
  COMPANION_RECONNECT_TTL_MS,
  COMPANION_PROTOCOL_VERSION,
  CompanionFrameType,
  encodeJsonFrame,
  isCompanionRole,
  type CompanionHello,
  type CompanionInvitePayload,
  type CompanionRole
} from '../../shared/companion'
import type { ControlEvent } from '../../shared/types'
import { ControlInjectParser } from '../scrcpy/controlParse'
import type { RelaySockets } from '../scrcpy/session'
import { getCompanionConfig } from './config'
import { detectLanIPv4 } from './lan'

/** Debug logger: writes to a file so relay/control lifecycle is observable without the dev terminal. */
function companionLog(msg: string): void {
  try {
    appendFileSync('/tmp/scrctl-companion.log', `${new Date().toISOString()} ${msg}\n`)
  } catch {
    // ignore logging errors
  }
}

export interface CompanionStreamBridge {
  /** Stop Desktop decode for serial and return raw scrcpy sockets for piping. */
  acquireRelay(serial: string): Promise<RelaySockets>
  releaseRelay(serial: string): void
  hasRelay(serial: string): boolean
  /**
   * When desktop group sync is on, replay a phone control event onto the other
   * selected devices (source serial is skipped; relay sessions cannot accept injects).
   */
  mirrorControl(serial: string, event: ControlEvent): void
}

interface Invite {
  token: string
  serial: string
  model?: string
  name?: string
  expiresAt: number
  /** Roles already claimed against this invite (video + control share one token). */
  claimed: Set<CompanionRole>
}

interface ClientState {
  socket: net.Socket
  buffer: Buffer
  serial: string | null
  role: CompanionRole | null
  authed: boolean
  /** After HelloOk, frames are done; remaining bytes are not companion frames. */
  piping: boolean
}

interface PendingPair {
  invite: Invite
  video: ClientState | null
  control: ClientState | null
  activating: boolean
}

interface ActiveRelay {
  serial: string
  videoClient: ClientState
  controlClient: ClientState
  device: RelaySockets
  /** Kept so the same QR token can reconnect after a pipe drop. */
  invite: Invite
}

/**
 * LAN TCP companion server: Hello handshake then raw scrcpy socket pipe.
 * Phone opens two TCP connections (role=video, role=control); Desktop only forwards.
 */
export class CompanionServer {
  private server: net.Server | null = null
  private invites = new Map<string, Invite>()
  private clients = new Set<ClientState>()
  private pending = new Map<string, PendingPair>()
  private active = new Map<string, ActiveRelay>()
  private listeningPort = 0
  private onRelayChange: ((serials: string[]) => void) | null = null

  constructor(private readonly bridge: CompanionStreamBridge) {}

  /** Desktop wall listens so tiles can show "phone controlled" without reclaiming the stream. */
  setOnRelayChange(cb: ((serials: string[]) => void) | null): void {
    this.onRelayChange = cb
  }

  isActive(serial: string): boolean {
    return this.active.has(serial)
  }

  /**
   * Force-drop the phone companion for a serial and revoke its invite/reconnect token
   * so Desktop can take the device back without an immediate phone auto-reconnect fight.
   */
  reclaim(serial: string): boolean {
    const pending = this.pending.get(serial)
    if (pending) {
      this.pending.delete(serial)
      for (const state of [pending.video, pending.control]) {
        if (!state) continue
        this.clients.delete(state)
        state.authed = false
        if (!state.socket.destroyed) state.socket.destroy()
      }
    }
    const wasActive = this.active.has(serial)
    if (wasActive) this.teardownRelay(serial, 'desktop reclaim', { revokeInvite: true })
    else this.revokeInvitesForSerial(serial)
    return wasActive || !!pending
  }

  private revokeInvitesForSerial(serial: string): void {
    for (const [token, inv] of this.invites) {
      if (inv.serial === serial) this.invites.delete(token)
    }
  }

  private notifyRelayChange(): void {
    this.onRelayChange?.([...this.active.keys()])
  }

  get port(): number {
    return this.listeningPort
  }

  async start(port?: number): Promise<number> {
    await this.stop()
    const cfg = getCompanionConfig()
    if (!cfg.enabled) return 0
    const listenPort = port ?? cfg.port
    this.server = net.createServer((socket) => this.onConnection(socket))
    await new Promise<void>((resolve, reject) => {
      this.server!.once('error', reject)
      this.server!.listen(listenPort, '0.0.0.0', () => {
        const addr = this.server!.address()
        this.listeningPort = typeof addr === 'object' && addr ? addr.port : listenPort
        resolve()
      })
    })
    return this.listeningPort
  }

  async stop(): Promise<void> {
    for (const serial of [...this.active.keys()]) this.teardownRelay(serial, 'server stop')
    for (const client of [...this.clients]) this.dropClient(client, 'server stop')
    this.pending.clear()
    const server = this.server
    this.server = null
    this.listeningPort = 0
    if (!server) return
    await new Promise<void>((resolve) => server.close(() => resolve()))
  }

  async restart(): Promise<number> {
    return this.start(getCompanionConfig().port)
  }

  createInvite(serial: string, meta?: { model?: string; name?: string }): {
    payload: CompanionInvitePayload
    expiresAt: number
  } {
    const cfg = getCompanionConfig()
    const host = cfg.hostOverride || detectLanIPv4()
    if (!host) throw new Error('could not detect LAN IP; set companion host override in settings')
    const port = this.listeningPort || cfg.port
    if (!port) throw new Error('companion server is not listening')
    const token = randomBytes(16).toString('hex')
    const expiresAt = Date.now() + COMPANION_INVITE_TTL_MS
    // Drop expired invites and any prior token for this serial (new QR replaces old).
    for (const [k, inv] of this.invites) {
      if (inv.serial === serial || inv.expiresAt < Date.now()) this.invites.delete(k)
    }
    this.invites.set(token, {
      token,
      serial,
      model: meta?.model,
      name: meta?.name,
      expiresAt,
      claimed: new Set()
    })
    const payload: CompanionInvitePayload = {
      v: COMPANION_PROTOCOL_VERSION,
      host,
      port,
      token,
      serial,
      model: meta?.model,
      name: meta?.name
    }
    return { payload, expiresAt }
  }

  status(): {
    enabled: boolean
    listening: boolean
    port: number
    host: string | null
    clients: number
    activeSerials: string[]
  } {
    const cfg = getCompanionConfig()
    return {
      enabled: cfg.enabled,
      listening: !!this.server?.listening,
      port: this.listeningPort || cfg.port,
      host: cfg.hostOverride || detectLanIPv4(),
      clients: this.clients.size,
      activeSerials: [...this.active.keys()]
    }
  }

  private onConnection(socket: net.Socket): void {
    socket.setNoDelay(true)
    socket.setKeepAlive(true)
    const state: ClientState = {
      socket,
      buffer: Buffer.alloc(0),
      serial: null,
      role: null,
      authed: false,
      piping: false
    }
    this.clients.add(state)

    socket.on('data', (chunk: Buffer) => {
      if (state.piping) return // pipe owns the socket
      // After HelloOk but before the scrcpy pipe attaches, raw control bytes may arrive.
      // Buffer them so startPipe can flush them to the device instead of dropping them.
      if (state.authed) {
        state.buffer = state.buffer.length ? Buffer.concat([state.buffer, chunk]) : chunk
        return
      }
      const data = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
      state.buffer = state.buffer.length ? Buffer.concat([state.buffer, data]) : data
      this.drain(state)
    })
    socket.on('error', () => this.dropClient(state, 'socket error'))
    socket.on('close', () => this.dropClient(state, 'closed'))

    setTimeout(() => {
      if (!state.authed && this.clients.has(state)) this.dropClient(state, 'handshake timeout')
    }, 10_000)
  }

  private drain(state: ClientState): void {
    for (;;) {
      if (state.piping) return
      if (state.authed) return // stop parsing frames after hello; any leftover bytes are raw scrcpy
      if (state.buffer.length < 4) return
      const length = state.buffer.readUInt32BE(0)
      if (length < 1 || length > 64 * 1024) {
        this.dropClient(state, 'bad frame length')
        return
      }
      if (state.buffer.length < 4 + length) return
      const body = state.buffer.subarray(4, 4 + length)
      state.buffer = state.buffer.subarray(4 + length)
      const type = body.readUInt8(0)
      const payload = body.subarray(1)
      this.onFrame(state, type, payload)
    }
  }

  private onFrame(state: ClientState, type: number, payload: Buffer): void {
    if (type === CompanionFrameType.Hello) {
      this.onHello(state, payload)
      return
    }
    // after auth only scrcpy bytes are expected; ignore stray companion frames
  }

  private onHello(state: ClientState, payload: Buffer): void {
    if (state.authed) return
    let hello: CompanionHello
    try {
      hello = JSON.parse(payload.toString('utf8')) as CompanionHello
    } catch {
      this.failHello(state, 'invalid hello')
      return
    }
    if (!isCompanionRole(hello.role)) {
      this.failHello(state, 'missing role')
      return
    }
    const invite = this.invites.get(String(hello.token || ''))
    if (!invite || invite.expiresAt < Date.now()) {
      this.failHello(state, 'invite expired')
      return
    }
    if (hello.serial && hello.serial !== invite.serial) {
      this.failHello(state, 'serial mismatch')
      return
    }
    if (invite.claimed.has(hello.role)) {
      this.failHello(state, 'role already claimed')
      return
    }
    if (this.active.has(invite.serial) || this.bridge.hasRelay(invite.serial)) {
      this.failHello(state, 'device busy')
      return
    }

    let pair = this.pending.get(invite.serial)
    if (!pair) {
      pair = { invite, video: null, control: null, activating: false }
      this.pending.set(invite.serial, pair)
    } else if (pair.invite.token !== invite.token) {
      this.failHello(state, 'device busy')
      return
    }

    if (hello.role === 'video' && pair.video) {
      this.failHello(state, 'video already connected')
      return
    }
    if (hello.role === 'control' && pair.control) {
      this.failHello(state, 'control already connected')
      return
    }

    invite.claimed.add(hello.role)
    state.authed = true
    state.serial = invite.serial
    state.role = hello.role
    companionLog(`onHello serial=${invite.serial} role=${hello.role}`)
    if (hello.role === 'video') pair.video = state
    else pair.control = state

    this.write(
      state,
      encodeJsonFrame(CompanionFrameType.HelloOk, {
        ok: true,
        serial: invite.serial,
        role: hello.role,
        model: invite.model,
        name: invite.name
      })
    )

    // Keep the invite token so Android auto-reconnect can reuse the same QR after a drop.
    void this.tryActivate(invite.serial)
  }

  private failHello(state: ClientState, error: string): void {
    this.write(state, encodeJsonFrame(CompanionFrameType.HelloFail, { ok: false, error }))
    this.dropClient(state, error)
  }

  private async tryActivate(serial: string): Promise<void> {
    const pair = this.pending.get(serial)
    if (!pair?.video || !pair.control || pair.activating) return
    pair.activating = true
    companionLog(`tryActivate serial=${serial} acquireRelay start`)
    const videoClient = pair.video
    const controlClient = pair.control
    const invite = pair.invite
    this.pending.delete(serial)

    try {
      const device = await this.bridge.acquireRelay(serial)
      companionLog(`tryActivate serial=${serial} acquireRelay ok`)
      if (!this.clients.has(videoClient) || !this.clients.has(controlClient)) {
        companionLog(`tryActivate serial=${serial} client gone during acquireRelay (video=${this.clients.has(videoClient)} control=${this.clients.has(controlClient)})`)
        invite.claimed.clear()
        this.bridge.releaseRelay(serial)
        device.video.destroy()
        device.control.destroy()
        return
      }
      this.startPipe(serial, videoClient, controlClient, device, invite)
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      console.error(`[companion] relay failed for ${serial}:`, message)
      companionLog(`tryActivate serial=${serial} acquireRelay FAILED: ${message}`)
      invite.claimed.clear()
      this.dropClient(videoClient, message)
      this.dropClient(controlClient, message)
    }
  }

  private startPipe(
    serial: string,
    videoClient: ClientState,
    controlClient: ClientState,
    device: RelaySockets,
    invite: Invite
  ): void {
    videoClient.piping = true
    controlClient.piping = true
    // Control bytes sent between HelloOk and the pipe attach were buffered; flush them below.
    const pendingControl = controlClient.buffer
    videoClient.buffer = Buffer.alloc(0)
    controlClient.buffer = Buffer.alloc(0)
    companionLog(`startPipe serial=${serial} pendingControl=${pendingControl.length}B`)

    const phoneVideo = videoClient.socket
    const phoneControl = controlClient.socket

    // Drop handshake `data` listeners. Leaving them in place (even with an early return)
    // races with the raw scrcpy forward and can swallow control inject bytes.
    phoneVideo.removeAllListeners('data')
    phoneControl.removeAllListeners('data')
    device.video.removeAllListeners('data')
    device.control.removeAllListeners('data')

    // Hold the invite open for the whole live session + reconnect window.
    invite.expiresAt = Date.now() + COMPANION_RECONNECT_TTL_MS
    this.invites.set(invite.token, invite)
    this.active.set(serial, { serial, videoClient, controlClient, device, invite })
    this.notifyRelayChange()

    const onBroken = (): void => this.teardownRelay(serial, 'pipe closed')

    phoneVideo.on('error', onBroken)
    phoneControl.on('error', onBroken)
    device.video.on('error', onBroken)
    device.control.on('error', onBroken)
    phoneVideo.on('close', onBroken)
    phoneControl.on('close', onBroken)
    device.video.on('close', onBroken)
    device.control.on('close', onBroken)

    // video: device → phone only (manual forward; avoids duplex pipe quirks)
    const forwardVideo = (chunk: Buffer): void => {
      if (phoneVideo.destroyed) return
      if (!phoneVideo.write(chunk) && !device.video.isPaused()) device.video.pause()
    }
    phoneVideo.on('drain', () => device.video.resume())
    if (device.videoHead.length) forwardVideo(device.videoHead)
    device.video.on('data', forwardVideo)

    // control: bidirectional manual forward (phone ↔ device)
    // Side-parse injects so group sync can mirror phone input to other selected devices.
    const injectParser = new ControlInjectParser()
    const forwardToDevice = (chunk: Buffer): void => {
      if (device.control.destroyed) return
      if (chunk.length >= 1 && chunk[0] === 0 && chunk.length >= 6) {
        console.log(`[companion ${serial}] control phone→device ${chunk.length}B type=${chunk[0]} keycode=${chunk.readInt32BE(2)}`)
        companionLog(`control phone→device serial=${serial} len=${chunk.length}B type=${chunk[0]} keycode=${chunk.readInt32BE(2)}`)
      }
      for (const event of injectParser.push(chunk)) {
        try {
          companionLog(`mirrorControl serial=${serial} event=${event.type}`)
          this.bridge.mirrorControl(serial, event)
        } catch (error) {
          companionLog(`mirrorControl failed serial=${serial}: ${error instanceof Error ? error.message : String(error)}`)
        }
      }
      if (!device.control.write(chunk) && !phoneControl.isPaused()) phoneControl.pause()
    }
    const forwardToPhone = (chunk: Buffer): void => {
      if (phoneControl.destroyed) return
      if (!phoneControl.write(chunk) && !device.control.isPaused()) device.control.pause()
    }
    phoneControl.on('drain', () => device.control.resume())
    device.control.on('drain', () => phoneControl.resume())
    phoneControl.on('data', forwardToDevice)
    device.control.on('data', forwardToPhone)

    // Flush control bytes buffered between HelloOk and the pipe attach.
    if (pendingControl.length) forwardToDevice(pendingControl)

    device.video.resume()
    device.control.resume()
    if (phoneControl.isPaused()) phoneControl.resume()
  }

  private teardownRelay(
    serial: string,
    reason: string,
    opts?: { revokeInvite?: boolean }
  ): void {
    companionLog(`teardownRelay serial=${serial} reason=${reason} revoke=${!!opts?.revokeInvite}`)
    const active = this.active.get(serial)
    if (!active) {
      this.bridge.releaseRelay(serial)
      return
    }
    this.active.delete(serial)
    this.notifyRelayChange()

    if (opts?.revokeInvite) {
      this.revokeInvitesForSerial(serial)
    } else {
      // Free roles and refresh TTL so the phone can reuse the same invite without rescanning.
      active.invite.claimed.clear()
      active.invite.expiresAt = Date.now() + COMPANION_RECONNECT_TTL_MS
      const superseded = [...this.invites.values()].some(
        (inv) => inv.serial === serial && inv.token !== active.invite.token
      )
      if (!superseded) {
        this.invites.set(active.invite.token, active.invite)
      }
    }

    const { videoClient, controlClient, device } = active
    try {
      device.video.removeAllListeners('data')
      device.control.removeAllListeners('data')
      videoClient.socket.removeAllListeners('data')
      controlClient.socket.removeAllListeners('data')
      device.video.unpipe()
      device.control.unpipe()
      videoClient.socket.unpipe()
      controlClient.socket.unpipe()
    } catch {
      // ignore
    }
    for (const s of [device.video, device.control, videoClient.socket, controlClient.socket]) {
      if (!s.destroyed) s.destroy()
    }
    this.clients.delete(videoClient)
    this.clients.delete(controlClient)
    this.bridge.releaseRelay(serial)
  }

  private write(state: ClientState, frame: Buffer): void {
    if (state.socket.destroyed) return
    try {
      state.socket.write(frame)
    } catch {
      this.dropClient(state, 'write failed')
    }
  }

  private dropClient(state: ClientState, reason: string): void {
    companionLog(`dropClient role=${state.role ?? 'none'} serial=${state.serial ?? 'none'} reason=${reason}`)
    if (state.serial && this.active.has(state.serial)) {
      this.teardownRelay(state.serial, reason)
      return
    }
    if (!this.clients.delete(state)) return

    if (state.serial) {
      const pair = this.pending.get(state.serial)
      if (pair) {
        if (pair.video === state) pair.video = null
        if (pair.control === state) pair.control = null
        if (!pair.video && !pair.control) this.pending.delete(state.serial)
        // free claimed role on invite so a retry can reconnect before TTL
        if (state.role) pair.invite.claimed.delete(state.role)
      }
    }

    state.authed = false
    if (!state.socket.destroyed) state.socket.destroy()
  }
}
