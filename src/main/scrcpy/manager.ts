import type { WebContents } from 'electron'
import { IPC } from '../../shared/ipc'
import type { StreamOptions } from '../../shared/stream'
import {
  MAX_APP_PAGE,
  MAX_APP_QUERY,
  MAX_CONCURRENT_STARTS,
  type AppIconEvent,
  type AppListPage,
  type AppPageRequest,
  type ControlEvent,
  type StreamEvent,
  type StreamPacket,
  type StreamProfile
} from '../../shared/types'
import { TaskQueue } from '../queue'
import { StreamSession, type RelaySockets } from './session'
import type { DeviceMessage } from './deviceMessages'
import { mockAppPage, mockIcon } from './mockApps'

/** How long the device gets to answer the request for a page of apps. */
const APP_LIST_TIMEOUT_MS = 10_000

interface AppRequest {
  id: number
  /** id of the request that started the current search; answers to requests before it are stale */
  generation: number
  pending: { resolve(page: AppListPage): void; reject(error: Error): void; timer: ReturnType<typeof setTimeout> } | null
}

interface Entry {
  session: StreamSession
  owner: WebContents | null
}

/**
 * Owns every scrcpy session. A session belongs to the window that asked for it and its packets
 * are only sent to that window. Session starts go through a queue so that connecting many
 * devices at once does not flood adb (QtScrcpy: kMaxConcurrentStarts).
 *
 * Phone companion takes an exclusive relay session (raw socket pipe); Desktop stops decoding
 * that device while the relay is active.
 */
export class StreamManager {
  private readonly entries = new Map<string, Entry>()
  private readonly closedByOwner = new WeakSet<StreamSession>()
  private readonly startQueue = new TaskQueue(MAX_CONCURRENT_STARTS)
  private lastTrafficIn = 0
  private lastTrafficOut = 0
  private closedIn = 0
  private closedOut = 0
  /** per window and device: the newest request for a page of apps; answers to older ones are dropped */
  private readonly appRequests = new Map<string, AppRequest>()
  private nextAppRequestId = 1
  /** serials currently reserved for phone scrcpy relay */
  private readonly relaySerials = new Set<string>()

  private key(owner: WebContents, serial: string, profile: StreamProfile): string {
    return `${owner.id}|${serial}|${profile}`
  }

  private relayKey(serial: string): string {
    return `relay|${serial}|full`
  }

  private emit(owner: WebContents, event: StreamEvent): void {
    if (!owner.isDestroyed()) owner.send(IPC.streamEvent, event)
  }

  start(owner: WebContents, serial: string, profile: StreamProfile, options?: Partial<StreamOptions>): void {
    const key = this.key(owner, serial, profile)
    if (this.entries.has(key)) return

    const relayActive = this.relaySerials.has(serial) || this.entries.has(this.relayKey(serial))
    if (relayActive) {
      // Phone companion owns the device exclusively — Desktop must not reclaim until the phone hangs up.
      this.emit(owner, { type: 'stopped', serial, profile, reason: 'companion relay' })
      if (profile !== 'wall') {
        this.emit(owner, {
          type: 'error',
          serial,
          profile,
          message: 'device is being controlled by phone companion'
        })
      }
      return
    }

    const session = new StreamSession(
      serial,
      profile,
      {
        onPacket: (kind, pts, data) => {
          if (owner.isDestroyed()) return
          const packet: StreamPacket = { serial, profile, kind, pts, data }
          owner.send(IPC.streamPacket, packet)
        },
        onStarted: (name) => {
          this.emit(owner, { type: 'started', serial, profile, name })
        },
        onSession: (width, height) => {
          this.emit(owner, { type: 'session', serial, profile, width, height })
        },
        onClockOffset: (offsetUs) => {
          this.emit(owner, { type: 'clock', serial, profile, offsetUs })
        },
        onDeviceMessage: (message) => this.onDeviceMessage(owner, serial, message),
        onStopped: (reason) => {
          if (profile === 'full') this.dropAppRequest(owner, serial)
          const entry = this.entries.get(key)
          if (entry?.session === session) {
            this.closedIn += session.bytesIn
            this.closedOut += session.bytesOut
            this.entries.delete(key)
          }
          if (!owner.isDestroyed()) owner.off('destroyed', onOwnerDestroyed)
          // the window asked for the stop itself: it may already have opened a new stream under the same key
          if (!this.closedByOwner.has(session)) this.emit(owner, { type: 'stopped', serial, profile, reason })
        }
      },
      options
    )
    this.entries.set(key, { session, owner })

    const onOwnerDestroyed = (): void => session.stop()
    owner.once('destroyed', onOwnerDestroyed)

    void this.startQueue.add(async () => {
      if (session.isStopped) return
      try {
        await session.start()
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        if (message !== 'stopped' && !session.isStopped) {
          this.emit(owner, { type: 'error', serial, profile, message })
        }
        session.stop(message)
      }
    })
  }

  /**
   * Stop Desktop streams for this serial and start a clean relay session.
   * Returns raw device sockets for the companion pipe.
   */
  async acquireRelay(serial: string): Promise<RelaySockets> {
    if (this.relaySerials.has(serial)) throw new Error('relay already active')
    this.relaySerials.add(serial)
    this.stopSessionsForSerial(serial, 'companion relay')

    const key = this.relayKey(serial)
    const profile: StreamProfile = 'full'
    const session = new StreamSession(
      serial,
      profile,
      {
        onPacket: () => {},
        onStarted: () => {},
        onSession: () => {},
        onStopped: (reason) => {
          const entry = this.entries.get(key)
          if (entry?.session === session) {
            this.closedIn += session.bytesIn
            this.closedOut += session.bytesOut
            this.entries.delete(key)
          }
          this.relaySerials.delete(serial)
          if (reason) console.log(`[relay ${serial}] stopped: ${reason}`)
        }
      },
      { mode: 'relay' }
    )
    this.entries.set(key, { session, owner: null })

    try {
      await this.startQueue.add(async () => {
        if (session.isStopped) throw new Error('stopped')
        await session.start()
      })
      if (session.isStopped) throw new Error('stopped')
      return session.takeRelaySockets()
    } catch (error) {
      this.relaySerials.delete(serial)
      this.closedByOwner.add(session)
      session.stop(error instanceof Error ? error.message : String(error))
      throw error
    }
  }

  /** Tear down the exclusive phone relay for a serial (if any). */
  releaseRelay(serial: string): void {
    this.relaySerials.delete(serial)
    const key = this.relayKey(serial)
    const entry = this.entries.get(key)
    if (!entry) return
    // Drop the entry immediately so companion reconnect does not see a stale hasRelay().
    this.entries.delete(key)
    this.closedByOwner.add(entry.session)
    entry.session.stop('relay released')
  }

  hasRelay(serial: string): boolean {
    return this.relaySerials.has(serial) || this.entries.has(this.relayKey(serial))
  }

  private stopSessionsForSerial(serial: string, reason: string): void {
    for (const [, entry] of [...this.entries]) {
      if (entry.session.serial !== serial) continue
      // Emit stopped to Desktop owners so the wall clears the tile decode.
      entry.session.stop(reason)
    }
  }

  stop(owner: WebContents, serial: string, profile: StreamProfile): void {
    const session = this.entries.get(this.key(owner, serial, profile))?.session
    if (!session) return
    this.closedByOwner.add(session)
    session.stop()
  }

  setVisible(owner: WebContents, serial: string, profile: StreamProfile, visible: boolean): void {
    this.entries.get(this.key(owner, serial, profile))?.session.setVisible(visible)
  }

  requestKeyFrame(owner: WebContents, serial: string, profile: StreamProfile): void {
    this.entries.get(this.key(owner, serial, profile))?.session.requestKeyFrame()
  }

  private appKey(owner: WebContents, serial: string): string {
    return `${owner.id}|${serial}`
  }

  /** The stream is gone: a page that was still being waited for will not come. */
  private dropAppRequest(owner: WebContents, serial: string): void {
    const key = this.appKey(owner, serial)
    const request = this.appRequests.get(key)
    this.appRequests.delete(key)
    if (request?.pending) {
      clearTimeout(request.pending.timer)
      request.pending.reject(new Error('stream stopped'))
    }
  }

  private onDeviceMessage(owner: WebContents, serial: string, message: DeviceMessage): void {
    const request = this.appRequests.get(this.appKey(owner, serial))
    if (!request || (message.type !== 'appList' && message.type !== 'appIcon' && message.type !== 'appIconEnd')) return
    if (message.requestId < request.generation) return // the answer to an older search
    if (message.type === 'appList') {
      const pending = request.pending
      if (!pending || message.requestId !== request.id) return
      clearTimeout(pending.timer)
      request.pending = null
      pending.resolve({ total: message.total, offset: message.offset, apps: message.apps })
    } else if (message.type === 'appIcon' && !owner.isDestroyed()) {
      const event: AppIconEvent = {
        serial,
        packageName: message.packageName,
        icon: message.png.length ? `data:image/png;base64,${message.png.toString('base64')}` : ''
      }
      owner.send(IPC.devicesAppIcon, event)
    }
  }

  /**
   * One page of the apps of a device, asked over the control channel of the window's full-size stream.
   * A newer request for the same device replaces the one before it (which then rejects). A `refresh`
   * request starts a new search: the device stops drawing the icons of the older search. Icons follow
   * their page as `devicesAppIcon` events.
   */
  listApps(owner: WebContents, serial: string, raw: AppPageRequest): Promise<AppListPage> {
    const req: AppPageRequest = {
      offset: Math.max(0, Math.min(0xffff, Math.floor(Number(raw.offset)) || 0)),
      limit: Math.max(1, Math.min(MAX_APP_PAGE, Math.floor(Number(raw.limit)) || MAX_APP_PAGE)),
      query: String(raw.query ?? '').slice(0, MAX_APP_QUERY),
      includeSystem: Boolean(raw.includeSystem),
      refresh: Boolean(raw.refresh)
    }
    const key = this.appKey(owner, serial)
    const old = this.appRequests.get(key)
    if (old?.pending) {
      clearTimeout(old.pending.timer)
      old.pending.reject(new Error('superseded'))
    }

    if (process.env.SCRCTL_MOCK === '1' && serial.startsWith('mock-')) {
      const page = mockAppPage(req)
      this.appRequests.set(key, { id: this.nextAppRequestId, generation: this.nextAppRequestId++, pending: null })
      setTimeout(() => {
        if (owner.isDestroyed()) return
        for (const app of page.apps) {
          const event: AppIconEvent = { serial, packageName: app.packageName, icon: mockIcon(app) }
          owner.send(IPC.devicesAppIcon, event)
        }
      }, 300)
      return new Promise((resolve) => setTimeout(() => resolve(page), 150))
    }

    const session = this.entries.get(this.key(owner, serial, 'full'))?.session
    if (!session?.canControl) {
      this.appRequests.delete(key)
      return Promise.reject(new Error('no control stream'))
    }
    const id = this.nextAppRequestId
    this.nextAppRequestId = this.nextAppRequestId >= 0x7fffffff ? 1 : this.nextAppRequestId + 1
    return new Promise<AppListPage>((resolve, reject) => {
      const timer = setTimeout(() => {
        const current = this.appRequests.get(key)
        if (current?.id === id && current.pending) {
          current.pending = null
          reject(new Error('timeout'))
        }
      }, APP_LIST_TIMEOUT_MS)
      const generation = req.refresh || !old ? id : old.generation
      this.appRequests.set(key, { id, generation, pending: { resolve, reject, timer } })
      const sent = session.requestApps({ requestId: id, withIcons: true, ...req })
      if (!sent) {
        clearTimeout(timer)
        this.appRequests.delete(key)
        reject(new Error('no control stream'))
      }
    })
  }

  private syncEnabled = false
  private syncSerials = new Set<string>()

  setGroupSync(enabled: boolean, serials: string[]): void {
    this.syncEnabled = enabled
    this.syncSerials = new Set(serials)
  }

  private find(serial: string, profile: StreamProfile): StreamSession | undefined {
    for (const { session } of this.entries.values()) {
      if (session.serial === serial && session.profile === profile && session.canControl) return session
    }
    return undefined
  }

  /**
   * Returns how many streams accepted the event. Sessions are looked up across windows: a pop-out
   * window drives the wall streams owned by the main window when group sync is on.
   */
  send(targets: { serial: string; profile: StreamProfile }[], event: ControlEvent, mirror: boolean): number {
    const sent = new Set<string>()
    const deliver = (serial: string, profile: StreamProfile): void => {
      const id = `${serial}|${profile}`
      if (sent.has(id)) return
      if (this.find(serial, profile)?.sendEvent(event)) sent.add(id)
    }
    for (const target of targets) deliver(target.serial, target.profile)
    if (mirror && this.syncEnabled) {
      const sources = new Set(targets.map((t) => t.serial))
      for (const serial of this.syncSerials) {
        if (!sources.has(serial)) deliver(serial, 'wall')
      }
    }
    return sent.size
  }

  /** Bytes received / sent since the previous call. */
  takeTraffic(): { down: number; up: number } {
    let totalIn = this.closedIn
    let totalOut = this.closedOut
    for (const { session } of this.entries.values()) {
      totalIn += session.bytesIn
      totalOut += session.bytesOut
    }
    const down = Math.max(0, totalIn - this.lastTrafficIn)
    const up = Math.max(0, totalOut - this.lastTrafficOut)
    this.lastTrafficIn = totalIn
    this.lastTrafficOut = totalOut
    return { down, up }
  }

  stopAll(): void {
    for (const { session } of [...this.entries.values()]) session.stop()
    this.relaySerials.clear()
  }
}
