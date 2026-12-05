/** Shared companion (LAN phone remote) handshake — video/control use raw scrcpy after HelloOk. */

export const COMPANION_PROTOCOL_VERSION = 1
export const DEFAULT_COMPANION_PORT = 27183
/** How long a fresh QR invite stays valid before first successful connect. */
export const COMPANION_INVITE_TTL_MS = 2 * 60 * 1000
/** After a live relay drops, how long the same token may reconnect without a new scan. */
export const COMPANION_RECONNECT_TTL_MS = 30 * 60 * 1000

/** Frame: u32be length (of type+payload) | u8 type | payload — handshake only */
export const CompanionFrameType = {
  Hello: 1,
  HelloOk: 2,
  HelloFail: 3
} as const

export type CompanionFrameType = (typeof CompanionFrameType)[keyof typeof CompanionFrameType]

export type CompanionRole = 'video' | 'control'

export interface CompanionInvitePayload {
  v: number
  host: string
  port: number
  token: string
  serial: string
  model?: string
  name?: string
}

export interface CompanionHello {
  v: number
  token: string
  serial: string
  role: CompanionRole
}

export interface CompanionHelloOk {
  ok: true
  serial: string
  role: CompanionRole
  model?: string
  name?: string
}

export interface CompanionHelloFail {
  ok: false
  error: string
}

export function encodeFrame(type: CompanionFrameType, payload: Buffer): Buffer {
  const body = Buffer.allocUnsafe(1 + payload.length)
  body.writeUInt8(type, 0)
  payload.copy(body, 1)
  const out = Buffer.allocUnsafe(4 + body.length)
  out.writeUInt32BE(body.length, 0)
  body.copy(out, 4)
  return out
}

export function encodeJsonFrame(type: CompanionFrameType, value: unknown): Buffer {
  return encodeFrame(type, Buffer.from(JSON.stringify(value), 'utf8'))
}

export function isCompanionRole(value: unknown): value is CompanionRole {
  return value === 'video' || value === 'control'
}
