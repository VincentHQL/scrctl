/**
 * Stream options: how the "stream and encoding" settings turn into scrcpy server parameters.
 * Shared by the renderer (which resolves them from the saved settings) and the main process
 * (which clamps them again).
 */
import { canDecode, type VideoCodec } from './encoders.ts'
import { PROFILES, type StreamProfile } from './types.ts'

/** Values offered by the max size select (QtScrcpy: maxSizeBox); 0 = the original resolution. */
export const MAX_SIZE_OPTIONS = [640, 720, 1080, 1280, 1920, 0] as const

/** Capture orientation offered by the settings (QtScrcpy: lockOrientationBox); -1 = not locked. */
export const ORIENTATION_OPTIONS = [-1, 0, 90, 180, 270] as const

export const BITRATE_RANGE_MBPS = { min: 1, max: 20 }
export const FPS_RANGE = { min: 15, max: 60 }

/** The settings that influence a stream. */
export interface StreamSettings {
  maxSize: number
  bitrateMbps: number
  maxFps: number
  lockOrientation: number
  stayAwake: boolean
  screenOff: boolean
  /** scrcpy video codec; only codecs this client decodes are accepted */
  videoCodec: VideoCodec
}

/** Stream parameters a device uses until it is given its own. */
export const DEFAULT_STREAM_SETTINGS: StreamSettings = {
  maxSize: 1280,
  bitrateMbps: 8,
  maxFps: 60,
  lockOrientation: -1,
  stayAwake: false,
  screenOff: false,
  videoCodec: 'h264'
}

/**
 * Reads stream settings from stored or otherwise untrusted data: anything missing or out of range
 * falls back to `fallback`, unknown keys (e.g. the removed encoder name) are dropped.
 */
export function normalizeStreamSettings(
  raw: unknown,
  fallback: StreamSettings = DEFAULT_STREAM_SETTINGS
): StreamSettings {
  const o = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const num = (value: unknown, min: number, max: number, def: number): number =>
    typeof value === 'number' && Number.isFinite(value) ? Math.round(clamp(value, min, max)) : def
  const flag = (value: unknown, def: boolean): boolean => (typeof value === 'boolean' ? value : def)
  return {
    maxSize: MAX_SIZE_OPTIONS.includes(o.maxSize as 640) ? (o.maxSize as number) : fallback.maxSize,
    bitrateMbps: num(o.bitrateMbps, BITRATE_RANGE_MBPS.min, BITRATE_RANGE_MBPS.max, fallback.bitrateMbps),
    maxFps: num(o.maxFps, FPS_RANGE.min, FPS_RANGE.max, fallback.maxFps),
    lockOrientation: ORIENTATION_OPTIONS.includes(o.lockOrientation as 0)
      ? (o.lockOrientation as number)
      : fallback.lockOrientation,
    stayAwake: flag(o.stayAwake, fallback.stayAwake),
    screenOff: flag(o.screenOff, fallback.screenOff),
    videoCodec: typeof o.videoCodec === 'string' && canDecode(o.videoCodec) ? o.videoCodec : fallback.videoCodec
  }
}

/** The stream part of a larger settings object (e.g. the app settings). */
export function pickStreamSettings(s: StreamSettings): StreamSettings {
  return {
    maxSize: s.maxSize,
    bitrateMbps: s.bitrateMbps,
    maxFps: s.maxFps,
    lockOrientation: s.lockOrientation,
    stayAwake: s.stayAwake,
    screenOff: s.screenOff,
    videoCodec: s.videoCodec
  }
}

/** What the main process needs to start a stream; plain numbers and ids, never raw command line text. */
export interface StreamOptions {
  /** longest side in px, 0 = original */
  maxSize: number
  /** bps */
  bitRate: number
  maxFps: number
  /** -1 = follow the device */
  lockOrientation: number
  stayAwake: boolean
  screenOff: boolean
  /** the device picks the encoder component for this codec */
  videoCodec: VideoCodec
}

const clamp = (value: number, min: number, max: number): number =>
  Math.min(max, Math.max(min, Number.isFinite(value) ? value : min))

/** Drops a codec this client cannot decode. */
function codecChoice(codec: string | undefined): VideoCodec {
  return codec && canDecode(codec) ? codec : 'h264'
}

/**
 * The pop-out ("full") stream follows the settings. The wall keeps its small fixed profile
 * (see PROFILES) and the settings only lower it, so a hundred streams stay cheap.
 */
export function resolveStreamOptions(profile: StreamProfile, s: StreamSettings): StreamOptions {
  const base = PROFILES[profile]
  const userBitRate = Math.round(s.bitrateMbps * 1_000_000)
  const videoCodec = codecChoice(s.videoCodec)

  if (profile === 'full') {
    return {
      maxSize: s.maxSize,
      bitRate: userBitRate,
      maxFps: s.maxFps,
      lockOrientation: s.lockOrientation,
      stayAwake: s.stayAwake,
      screenOff: s.screenOff,
      videoCodec
    }
  }
  return {
    maxSize: s.maxSize > 0 ? Math.min(s.maxSize, base.maxSize) : base.maxSize,
    bitRate: Math.min(userBitRate, base.bitRate),
    maxFps: Math.min(s.maxFps, base.maxFps),
    lockOrientation: s.lockOrientation,
    stayAwake: s.stayAwake,
    screenOff: s.screenOff,
    videoCodec
  }
}

/** Options as received over IPC: anything missing or out of range falls back to the profile defaults. */
export function sanitizeStreamOptions(profile: StreamProfile, raw: Partial<StreamOptions> | undefined): StreamOptions {
  const base = PROFILES[profile]
  const o = raw ?? {}
  const orientation = ORIENTATION_OPTIONS.includes(o.lockOrientation as 0) ? (o.lockOrientation as number) : -1
  return {
    maxSize: MAX_SIZE_OPTIONS.includes(o.maxSize as 640) ? (o.maxSize as number) : base.maxSize,
    bitRate: Math.round(
      clamp(o.bitRate ?? base.bitRate, BITRATE_RANGE_MBPS.min * 1_000_000, BITRATE_RANGE_MBPS.max * 1_000_000)
    ),
    maxFps: Math.round(clamp(o.maxFps ?? base.maxFps, FPS_RANGE.min, FPS_RANGE.max)),
    lockOrientation: orientation,
    stayAwake: o.stayAwake === true,
    screenOff: o.screenOff === true,
    videoCodec: codecChoice(o.videoCodec)
  }
}

/** The scrcpy server arguments (`key=value`) a set of options translates to. */
export function serverArgs(options: StreamOptions): string[] {
  const args = [`video_bit_rate=${options.bitRate}`]
  if (options.maxSize > 0) args.push(`max_size=${options.maxSize}`)
  args.push(`max_fps=${options.maxFps}`)
  if (options.lockOrientation >= 0) args.push(`capture_orientation=@${options.lockOrientation}`)
  if (options.stayAwake) args.push('stay_awake=true')
  args.push(`video_codec=${options.videoCodec}`)
  return args
}
