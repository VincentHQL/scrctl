import type { PacketKind } from '@shared/types'

/** Finds the SPS NAL unit (type 7) of an Annex B buffer and builds the WebCodecs codec string from it. */
export function codecStringFromAnnexB(data: Uint8Array): string | null {
  for (let i = 0; i + 6 < data.length; i++) {
    if (data[i] === 0 && data[i + 1] === 0 && (data[i + 2] === 1 || (data[i + 2] === 0 && data[i + 3] === 1))) {
      const nal = i + (data[i + 2] === 1 ? 3 : 4)
      if ((data[nal] & 0x1f) === 7 && nal + 3 < data.length) {
        const hex = (n: number): string => n.toString(16).padStart(2, '0')
        return `avc1.${hex(data[nal + 1])}${hex(data[nal + 2])}${hex(data[nal + 3])}`
      }
    }
  }
  return null
}

export interface H264DecoderOptions {
  hardware: boolean
  onFrame: (frame: VideoFrame) => void
  onError?: (error: Error) => void
  /**
   * The decoder lost the picture (it fell behind, or failed) and can only go on from a key frame. The owner asks
   * the device for one: without that, the picture stays frozen until the next regular key frame (every 10 s).
   * Called again every `KEY_FRAME_RETRY_MS` while the key frame has not come.
   */
  onNeedKeyFrame?: () => void
}

const KEY_FRAME_RETRY_MS = 1000

/**
 * Thin wrapper over WebCodecs' VideoDecoder for the scrcpy packet stream:
 * the config packet (SPS/PPS) is prepended to the next key frame, delta frames are dropped
 * until a key frame arrived and when the decoder falls behind.
 */
export class H264Decoder {
  private decoder: VideoDecoder | null = null
  private config: Uint8Array | null = null
  private waitingForKey = true
  /** the picture was lost (not just not started yet): a key frame is being asked for */
  private stalled = false
  private lastKeyRequest = 0
  private closed = false
  framesIn = 0
  framesDecoded = 0
  framesDropped = 0

  constructor(private readonly options: H264DecoderOptions) {}

  /** True once the decoder has a key frame to start from. */
  get needsKeyFrame(): boolean {
    return this.waitingForKey
  }

  push(kind: PacketKind, pts: number, data: Uint8Array): void {
    if (this.closed) return
    if (kind === 'config') {
      this.config = data
      this.waitingForKey = true
      return
    }
    if (this.waitingForKey) {
      if (kind !== 'key' || !this.config) {
        // the request may have been lost (stream restarting, device busy): ask again while frames are skipped
        if (this.stalled && performance.now() - this.lastKeyRequest >= KEY_FRAME_RETRY_MS) this.requestKeyFrame()
        return
      }
      if (!this.start(this.config)) return
      this.waitingForKey = false
      this.stalled = false
      const joined = new Uint8Array(this.config.length + data.length)
      joined.set(this.config, 0)
      joined.set(data, this.config.length)
      this.decode('key', pts, joined)
      return
    }
    if (!this.decoder || this.decoder.state !== 'configured') return
    // latency over completeness: when the decoder is behind, wait for the next key frame
    if (kind === 'delta' && this.decoder.decodeQueueSize > 6) {
      this.framesDropped++
      this.lose()
      return
    }
    this.decode(kind, pts, data)
  }

  /** The picture is lost: skip frames until a key frame, and ask the device for one right away. */
  private lose(): void {
    this.waitingForKey = true
    this.stalled = true
    this.requestKeyFrame()
  }

  private requestKeyFrame(): void {
    this.lastKeyRequest = performance.now()
    this.options.onNeedKeyFrame?.()
  }

  close(): void {
    this.closed = true
    this.disposeDecoder()
  }

  private start(config: Uint8Array): boolean {
    const codec = codecStringFromAnnexB(config)
    if (!codec) return false
    this.disposeDecoder()
    const decoder = new VideoDecoder({
      output: (frame) => {
        this.framesDecoded++
        this.options.onFrame(frame)
      },
      error: (error) => {
        if (!this.closed) this.lose()
        this.options.onError?.(error)
      }
    })
    try {
      decoder.configure({
        codec,
        optimizeForLatency: true,
        hardwareAcceleration: this.options.hardware ? 'prefer-hardware' : 'prefer-software'
      })
    } catch (error) {
      this.options.onError?.(error as Error)
      return false
    }
    this.decoder = decoder
    return true
  }

  private decode(kind: PacketKind, pts: number, data: Uint8Array): void {
    this.framesIn++
    try {
      this.decoder?.decode(
        new EncodedVideoChunk({ type: kind === 'key' ? 'key' : 'delta', timestamp: pts, data })
      )
    } catch (error) {
      this.lose()
      this.options.onError?.(error as Error)
    }
  }

  private disposeDecoder(): void {
    if (this.decoder && this.decoder.state !== 'closed') {
      try {
        this.decoder.close()
      } catch {
        // already closed
      }
    }
    this.decoder = null
  }
}
