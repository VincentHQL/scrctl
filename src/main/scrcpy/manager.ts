import type { WebContents } from 'electron'
import { IPC } from '../../shared/ipc'
import type { StreamOptions } from '../../shared/stream'
import {
  MAX_CONCURRENT_STARTS,
  type ControlEvent,
  type StreamEvent,
  type StreamPacket,
  type StreamProfile
} from '../../shared/types'
import { TaskQueue } from '../queue'
import { StreamSession } from './session'

interface Entry {
  session: StreamSession
  owner: WebContents
}

/**
 * Owns every scrcpy session. A session belongs to the window that asked for it and its packets
 * are only sent to that window. Session starts go through a queue so that connecting many
 * devices at once does not flood adb (QtScrcpy: kMaxConcurrentStarts).
 */
export class StreamManager {
  private readonly entries = new Map<string, Entry>()
  private readonly closedByOwner = new WeakSet<StreamSession>()
  private readonly startQueue = new TaskQueue(MAX_CONCURRENT_STARTS)
  private lastTrafficIn = 0
  private lastTrafficOut = 0
  private closedIn = 0
  private closedOut = 0

  private key(owner: WebContents, serial: string, profile: StreamProfile): string {
    return `${owner.id}|${serial}|${profile}`
  }

  private emit(owner: WebContents, event: StreamEvent): void {
    if (!owner.isDestroyed()) owner.send(IPC.streamEvent, event)
  }

  start(owner: WebContents, serial: string, profile: StreamProfile, options?: Partial<StreamOptions>): void {
    const key = this.key(owner, serial, profile)
    if (this.entries.has(key)) return

    const session = new StreamSession(
      serial,
      profile,
      {
        onPacket: (kind, pts, data) => {
          if (owner.isDestroyed()) return
          const packet: StreamPacket = { serial, profile, kind, pts, data }
          owner.send(IPC.streamPacket, packet)
        },
        onStarted: (name) => this.emit(owner, { type: 'started', serial, profile, name }),
        onSession: (width, height) => this.emit(owner, { type: 'session', serial, profile, width, height }),
        onStopped: (reason) => {
          const entry = this.entries.get(key)
          if (entry?.session === session) {
            this.closedIn += session.bytesIn
            this.closedOut += session.bytesOut
            this.entries.delete(key)
          }
          // the window asked for the stop itself: it may already have opened a new stream under the same key
          if (!this.closedByOwner.has(session)) this.emit(owner, { type: 'stopped', serial, profile, reason })
        }
      },
      options
    )
    this.entries.set(key, { session, owner })

    owner.once('destroyed', () => session.stop())

    void this.startQueue.add(async () => {
      if (session.isStopped) return
      try {
        await session.start()
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        if (message !== 'stopped' && !session.isStopped) this.emit(owner, { type: 'error', serial, profile, message })
        session.stop(message)
      }
    })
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
  }
}
