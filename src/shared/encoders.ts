/**
 * Video encoders as printed by the scrcpy server with `list_encoders=true`
 * (the same list `scrcpy --list-encoders` shows). The server asks Android's
 * MediaCodecList for every encoder that supports a known video mime type and
 * logs one line per encoder:
 *
 *     --video-codec=h264 --video-encoder=c2.qti.avc.encoder          (hw) [vendor]
 */

/** Codecs the scrcpy server knows about. */
export const VIDEO_CODECS = ['h264', 'h265', 'av1', 'vp8', 'vp9'] as const
export type VideoCodec = (typeof VIDEO_CODECS)[number]

/** Codecs this client can actually decode. The device may report more. */
export const DECODABLE_VIDEO_CODECS: readonly VideoCodec[] = ['h264']

export const VIDEO_CODEC_LABEL: Record<VideoCodec, string> = {
  h264: 'H.264 (AVC)',
  h265: 'H.265 (HEVC)',
  av1: 'AV1',
  vp8: 'VP8',
  vp9: 'VP9'
}

export type EncoderAccel = '' | 'sw' | 'hw' | 'hybrid'

/** One video encoder reported by a device. */
export interface VideoEncoderInfo {
  codec: VideoCodec
  /** `video_encoder` value, e.g. `c2.qti.avc.encoder` */
  name: string
  /** empty on Android 9 and older, which print no acceleration hint */
  accel: EncoderAccel
  vendor: boolean
  /** set when the server marks the encoder as an alias */
  aliasFor: string
}

/** What one device answered. `error` is empty when the query succeeded. */
export interface EncoderReport {
  serial: string
  model: string
  encoders: VideoEncoderInfo[]
  error: string
}

const LINE =
  /--video-codec=([a-z0-9]+)\s+--video-encoder=(\S+)(?:\s+\((sw|hw|hybrid)\))?(?:\s+\[vendor\])?(?:\s+\(alias for ([^)]+)\))?/

/** Pulls the video encoders out of a scrcpy server log. Audio lines are ignored. */
export function parseVideoEncoders(log: string): VideoEncoderInfo[] {
  const seen = new Set<string>()
  const encoders: VideoEncoderInfo[] = []
  for (const line of log.split(/\r?\n/)) {
    const match = LINE.exec(line)
    if (!match) continue
    const codec = match[1]
    if (!VIDEO_CODECS.includes(codec as VideoCodec)) continue
    const name = match[2]
    const key = `${codec}\0${name}`
    if (seen.has(key)) continue
    seen.add(key)
    encoders.push({
      codec: codec as VideoCodec,
      name,
      accel: (match[3] as EncoderAccel) || '',
      vendor: line.includes('[vendor]'),
      aliasFor: match[4] ?? ''
    })
  }
  return encoders
}

/** The codec types a device can encode, from the encoders it reported. */
export function supportedCodecs(encoders: readonly VideoEncoderInfo[]): VideoCodec[] {
  return VIDEO_CODECS.filter((codec) => encoders.some((encoder) => encoder.codec === codec))
}

export function canDecode(codec: string): codec is VideoCodec {
  return DECODABLE_VIDEO_CODECS.includes(codec as VideoCodec)
}
