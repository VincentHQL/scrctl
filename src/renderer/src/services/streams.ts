import { resolveStreamOptions } from '@shared/stream'
import type { ControlEvent, StreamEvent, StreamPacket, StreamProfile } from '@shared/types'
import { useDeviceStreamStore } from '@/stores/deviceStream'

export interface StreamHooks {
  onPacket?: (packet: StreamPacket) => void
  onEvent?: (event: StreamEvent) => void
}

const hooksByKey = new Map<string, StreamHooks>()
let listening = false

const keyOf = (serial: string, profile: StreamProfile): string => `${serial}|${profile}`

/** One IPC listener for all tiles; packets are dispatched by (serial, profile). */
function ensureListening(): void {
  if (listening) return
  listening = true
  window.scrctl.stream.onPacket((p) => hooksByKey.get(keyOf(p.serial, p.profile))?.onPacket?.(p))
  window.scrctl.stream.onEvent((e) => hooksByKey.get(keyOf(e.serial, e.profile))?.onEvent?.(e))
}

export interface StreamHandle {
  setVisible(visible: boolean): void
  /** asks the device for a key frame now (the decoder lost the picture) */
  requestKeyFrame(): void
  /** `mirror` also replays the event on the group sync devices (when sync is on). */
  send(event: ControlEvent, mirror?: boolean): void
  close(): void
}

/**
 * The stream options a device gets for a profile: its own parameters, or the defaults of the settings page.
 * Part of a stream's identity (changes need a restart).
 */
export function streamOptionsFor(profile: StreamProfile, serial: string): ReturnType<typeof resolveStreamOptions> {
  return resolveStreamOptions(profile, useDeviceStreamStore().paramsOf(serial))
}

export function openStream(serial: string, profile: StreamProfile, hooks: StreamHooks): StreamHandle {
  ensureListening()
  const key = keyOf(serial, profile)
  hooksByKey.set(key, hooks)
  void window.scrctl.stream.start(serial, profile, streamOptionsFor(profile, serial))
  let closed = false
  return {
    setVisible(visible) {
      if (!closed) void window.scrctl.stream.setVisible(serial, profile, visible)
    },
    requestKeyFrame() {
      if (!closed) void window.scrctl.stream.requestKeyFrame(serial, profile)
    },
    send(event, mirror = false) {
      if (!closed) void window.scrctl.control.send([{ serial, profile }], event, mirror)
    },
    close() {
      if (closed) return
      closed = true
      if (hooksByKey.get(key) === hooks) hooksByKey.delete(key)
      void window.scrctl.stream.stop(serial, profile)
    }
  }
}

/** Sends one control event to many devices that currently stream (group control). */
export function broadcastControl(
  serials: string[],
  profile: StreamProfile,
  event: ControlEvent
): Promise<number> {
  return window.scrctl.control.send(
    serials.map((serial) => ({ serial, profile })),
    event
  )
}
