import assert from 'node:assert/strict'
import { test } from 'node:test'
import { displayPowerMessage } from '../src/main/scrcpy/control.ts'
import {
  DEFAULT_STREAM_SETTINGS,
  normalizeStreamSettings,
  pickStreamSettings,
  resolveStreamOptions,
  sanitizeStreamOptions,
  serverArgs,
  type StreamSettings
} from '../src/shared/stream.ts'

const settings: StreamSettings = {
  maxSize: 1920,
  bitrateMbps: 12,
  maxFps: 45,
  lockOrientation: -1,
  stayAwake: false,
  screenOff: false,
  videoCodec: 'h264'
}

test('the pop-out stream follows the settings', () => {
  const o = resolveStreamOptions('full', settings)
  assert.deepEqual(o, {
    maxSize: 1920,
    bitRate: 12_000_000,
    maxFps: 45,
    lockOrientation: -1,
    stayAwake: false,
    screenOff: false,
    videoCodec: 'h264'
  })
})

test('the wall stream is only ever lowered by the settings', () => {
  const high = resolveStreamOptions('wall', settings)
  assert.equal(high.maxSize, 640)
  assert.equal(high.bitRate, 1_000_000)
  assert.equal(high.maxFps, 15)
  const low = resolveStreamOptions('wall', { ...settings, maxSize: 0, bitrateMbps: 1, maxFps: 15 })
  assert.equal(low.maxSize, 640)
  const small = resolveStreamOptions('wall', { ...settings, maxSize: 640 })
  assert.equal(small.maxSize, 640)
})

test('server arguments', () => {
  const args = serverArgs(
    resolveStreamOptions('full', { ...settings, maxSize: 0, lockOrientation: 90, stayAwake: true })
  )
  assert.deepEqual(args, [
    'video_bit_rate=12000000',
    'max_fps=45',
    'capture_orientation=@90',
    'stay_awake=true',
    'video_codec=h264'
  ])
  // the encoder component is never chosen by the client, the device picks it for the codec
  assert.ok(!args.some((arg) => arg.startsWith('video_encoder')))
})

test('options from IPC are sanitized', () => {
  const o = sanitizeStreamOptions('full', {
    maxSize: 7,
    bitRate: 1e12,
    maxFps: -3,
    lockOrientation: 45
  })
  assert.equal(o.maxSize, 1280)
  assert.equal(o.bitRate, 20_000_000)
  assert.equal(o.maxFps, 15)
  assert.equal(o.lockOrientation, -1)
  assert.equal(o.videoCodec, 'h264')
  // a codec the client cannot decode falls back to H.264, and an encoder name is ignored
  const other = sanitizeStreamOptions('full', { videoCodec: 'h265', videoEncoder: 'rm -rf /' } as never)
  assert.equal(other.videoCodec, 'h264')
  assert.ok(!('videoEncoder' in other))
  assert.equal(sanitizeStreamOptions('wall', undefined).maxSize, 640)
})

test('display power message', () => {
  assert.deepEqual([...displayPowerMessage(false)], [10, 0])
  assert.deepEqual([...displayPowerMessage(true)], [10, 1])
})

test('stored stream settings get defaults for what is missing', () => {
  assert.deepEqual(normalizeStreamSettings(undefined), DEFAULT_STREAM_SETTINGS)
  assert.deepEqual(normalizeStreamSettings('nonsense'), DEFAULT_STREAM_SETTINGS)
  const partial = normalizeStreamSettings({ maxFps: 30, stayAwake: true })
  assert.equal(partial.maxFps, 30)
  assert.equal(partial.stayAwake, true)
  assert.equal(partial.maxSize, DEFAULT_STREAM_SETTINGS.maxSize)
  assert.equal(partial.bitrateMbps, DEFAULT_STREAM_SETTINGS.bitrateMbps)
})

test('stored stream settings lose invalid values and unknown keys', () => {
  const o = normalizeStreamSettings({
    maxSize: 7,
    bitrateMbps: 999,
    maxFps: 'fast',
    lockOrientation: 45,
    stayAwake: 'yes',
    screenOff: true,
    videoCodec: 'h265',
    videoEncoder: 'c2.qti.avc.encoder'
  })
  assert.deepEqual(o, {
    maxSize: DEFAULT_STREAM_SETTINGS.maxSize,
    bitrateMbps: 20,
    maxFps: DEFAULT_STREAM_SETTINGS.maxFps,
    lockOrientation: -1,
    stayAwake: false,
    screenOff: true,
    videoCodec: 'h264'
  })
  // invalid values fall back to the given base, e.g. the defaults of the settings page
  const base = { ...DEFAULT_STREAM_SETTINGS, maxFps: 30, maxSize: 720 }
  const fromBase = normalizeStreamSettings({ maxFps: 'x', maxSize: 7 }, base)
  assert.equal(fromBase.maxFps, 30)
  assert.equal(fromBase.maxSize, 720)
})

test('the stream part is picked out of a larger settings object', () => {
  const picked = pickStreamSettings({ ...settings, autoThrottle: true } as StreamSettings)
  assert.deepEqual(picked, settings)
})
