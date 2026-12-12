import { H264Decoder } from '@/services/h264'

/**
 * Decode benchmark for the wall: how many concurrent WebCodecs H.264 decoders can the renderer
 * sustain at the wall stream spec (360x640, 1 Mbps, 15 fps)?
 *
 * No devices are needed: a synthetic animation is encoded once with VideoEncoder and the resulting
 * packets are replayed to N decoders in the same shape the main process forwards them
 * (a config packet, then key/delta packets).
 */

const WIDTH = 360
const HEIGHT = 640
const FPS = 15
const GOP = 15
const FRAME_COUNT = 45

export interface Packet {
  kind: 'config' | 'key' | 'delta'
  pts: number
  data: Uint8Array
}

export interface BenchRun {
  decoders: number
  hardware: boolean
  seconds: number
  /** decoded frames per second, averaged over the decoders (target: 15) */
  avgFps: number
  /** slowest decoder */
  minFps: number
  errors: number
  firstError: string
  droppedFrames: number
  /** rAF intervals above 50 ms: UI jank caused by decoding + drawing */
  longFrames: number
  avgRafMs: number
}

/** Splits an Annex B buffer into NAL units (without start codes). */
function splitNals(data: Uint8Array): Uint8Array[] {
  const starts: { pos: number; len: number }[] = []
  for (let i = 0; i + 3 < data.length; i++) {
    if (data[i] === 0 && data[i + 1] === 0) {
      if (data[i + 2] === 1) {
        starts.push({ pos: i, len: 3 })
        i += 2
      } else if (data[i + 2] === 0 && data[i + 3] === 1) {
        // a 4-byte start code must not be matched a second time as a 3-byte one
        starts.push({ pos: i, len: 4 })
        i += 3
      }
    }
  }
  return starts.map((s, idx) => {
    const end = idx + 1 < starts.length ? starts[idx + 1].pos : data.length
    return data.subarray(s.pos + s.len, end)
  })
}

function joinNals(nals: Uint8Array[]): Uint8Array {
  const total = nals.reduce((n, nal) => n + 4 + nal.length, 0)
  const out = new Uint8Array(total)
  let offset = 0
  for (const nal of nals) {
    out.set([0, 0, 0, 1], offset)
    out.set(nal, offset + 4)
    offset += 4 + nal.length
  }
  return out
}

/** Encodes an animation into scrcpy-shaped packets: [config, key, delta...]. */
export async function encodeTestStream(): Promise<Packet[]> {
  const canvas = new OffscreenCanvas(WIDTH, HEIGHT)
  const ctx = canvas.getContext('2d')!
  const chunks: { key: boolean; ts: number; data: Uint8Array }[] = []
  let failure: Error | null = null

  const encoder = new VideoEncoder({
    output: (chunk) => {
      const data = new Uint8Array(chunk.byteLength)
      chunk.copyTo(data)
      chunks.push({ key: chunk.type === 'key', ts: chunk.timestamp, data })
    },
    error: (e) => {
      failure = e
    }
  })
  encoder.configure({
    codec: 'avc1.42001f',
    width: WIDTH,
    height: HEIGHT,
    bitrate: 1_000_000,
    framerate: FPS,
    latencyMode: 'realtime',
    avc: { format: 'annexb' }
  })

  for (let i = 0; i < FRAME_COUNT; i++) {
    const t = i / FRAME_COUNT
    const gradient = ctx.createLinearGradient(0, 0, WIDTH, HEIGHT)
    gradient.addColorStop(0, `hsl(${Math.round(t * 360)} 70% 45%)`)
    gradient.addColorStop(1, `hsl(${Math.round(t * 360 + 120) % 360} 70% 25%)`)
    ctx.fillStyle = gradient
    ctx.fillRect(0, 0, WIDTH, HEIGHT)
    ctx.fillStyle = 'rgba(255,255,255,0.85)'
    for (let b = 0; b < 6; b++) {
      ctx.fillRect(((i * (7 + b * 3) + b * 53) % (WIDTH - 60)), 40 + b * 95, 60, 60)
    }
    const frame = new VideoFrame(canvas, { timestamp: Math.round((i * 1_000_000) / FPS) })
    encoder.encode(frame, { keyFrame: i % GOP === 0 })
    frame.close()
  }
  await encoder.flush()
  encoder.close()
  if (failure) throw failure
  if (!chunks.length || !chunks[0].key) throw new Error('encoder produced no key frame')

  const nalsOfFirstKey = splitNals(chunks[0].data)
  const parameterSets = nalsOfFirstKey.filter((n) => (n[0] & 0x1f) === 7 || (n[0] & 0x1f) === 8)
  if (parameterSets.length < 2) throw new Error('no SPS/PPS found in the encoded stream')

  const packets: Packet[] = [{ kind: 'config', pts: 0, data: joinNals(parameterSets) }]
  for (const chunk of chunks) {
    // like scrcpy, SPS/PPS travel in the config packet only
    const nals = splitNals(chunk.data).filter((n) => {
      const type = n[0] & 0x1f
      return type !== 7 && type !== 8 && type !== 9
    })
    packets.push({ kind: chunk.key ? 'key' : 'delta', pts: chunk.ts, data: joinNals(nals) })
  }
  return packets
}

/** Replays the packets to `count` decoders for `seconds` and measures throughput and UI jank. */
export async function runBench(
  packets: Packet[],
  count: number,
  hardware: boolean,
  seconds: number
): Promise<BenchRun> {
  const config = packets[0]
  const frames = packets.slice(1)
  let errors = 0
  let firstError = ''

  const canvases = Array.from({ length: count }, () => {
    const c = document.createElement('canvas')
    c.width = 108
    c.height = 192
    return c
  })
  const decoders = canvases.map((canvas, index) => {
    let lastDraw = 0
    return new H264Decoder({
      hardware,
      onFrame: (frame) => {
        const now = performance.now()
        // same policy as DeviceTile: repaint the thumbnail at 5 fps only
        if (now - lastDraw >= 200) {
          lastDraw = now
          canvas.getContext('2d')?.drawImage(frame, 0, 0, canvas.width, canvas.height)
        }
        frame.close()
        void index
      },
      onError: (error) => {
        errors++
        if (!firstError) firstError = `${error.name}: ${error.message}`
      }
    })
  })

  // jank probe
  let longFrames = 0
  let rafCount = 0
  let rafTotal = 0
  let lastRaf = performance.now()
  let probing = true
  const probe = (now: number): void => {
    const delta = now - lastRaf
    lastRaf = now
    rafCount++
    rafTotal += delta
    if (delta > 50) longFrames++
    if (probing) requestAnimationFrame(probe)
  }
  requestAnimationFrame(probe)

  const cursors = decoders.map((_, i) => i % frames.length)
  const sent = decoders.map(() => 0)
  const interval = 1000 / FPS
  const started = performance.now()
  let tick = 0

  await new Promise<void>((resolve) => {
    const timer = setInterval(() => {
      tick++
      for (let i = 0; i < decoders.length; i++) {
        const frame = frames[cursors[i]]
        // like the real stream: one config packet at the start, then key/delta packets
        if (sent[i] === 0) decoders[i].push('config', 0, config.data)
        decoders[i].push(frame.kind, frame.pts + tick * 1_000_000, frame.data)
        sent[i]++
        cursors[i] = (cursors[i] + 1) % frames.length
      }
      if (performance.now() - started >= seconds * 1000) {
        clearInterval(timer)
        resolve()
      }
    }, interval)
  })

  // give pending frames a moment to come out
  await new Promise((r) => setTimeout(r, 300))
  probing = false
  const elapsed = (performance.now() - started) / 1000

  const perDecoder = decoders.map((d) => d.framesDecoded / elapsed)
  const dropped = decoders.reduce((n, d) => n + d.framesDropped, 0)
  decoders.forEach((d) => d.close())

  return {
    decoders: count,
    hardware,
    seconds: Math.round(elapsed * 10) / 10,
    avgFps: Math.round((perDecoder.reduce((a, b) => a + b, 0) / count) * 10) / 10,
    minFps: Math.round(Math.min(...perDecoder) * 10) / 10,
    errors,
    firstError,
    droppedFrames: dropped,
    longFrames,
    avgRafMs: rafCount ? Math.round((rafTotal / rafCount) * 10) / 10 : 0
  }
}
