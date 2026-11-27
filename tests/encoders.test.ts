import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parseVideoEncoders, supportedCodecs } from '../src/shared/encoders.ts'

// The shape of what `scrcpy --list-encoders` prints: one INFO line, then the
// encoder lines (they share the same log message, so only the first line is prefixed).
const LOG = `
[server] INFO: Device: [Google] google Pixel (Android 14)
[server] INFO: List of video encoders:
    --video-codec=h264 --video-encoder=c2.qti.avc.encoder                   (hw) [vendor]
    --video-codec=h264 --video-encoder=c2.android.avc.encoder               (sw)
    --video-codec=h264 --video-encoder=c2.qti.avc.encoder                   (hw) [vendor]
    --video-codec=h265 --video-encoder=c2.qti.hevc.encoder                  (hw) [vendor] (alias for c2.qti.hevc.encoder.real)
    --video-codec=av1 --video-encoder=c2.android.av1.encoder                (sw)
[server] INFO: List of audio encoders:
    --audio-codec=opus --audio-encoder=c2.android.opus.encoder              (sw)
    --video-codec=h264 --video-encoder=OMX.google.h264.encoder
`

test('parses the video encoder list and ignores audio', () => {
  const encoders = parseVideoEncoders(LOG)
  assert.deepEqual(
    encoders.map((e) => [e.codec, e.name, e.accel, e.vendor, e.aliasFor]),
    [
      ['h264', 'c2.qti.avc.encoder', 'hw', true, ''],
      ['h264', 'c2.android.avc.encoder', 'sw', false, ''],
      ['h265', 'c2.qti.hevc.encoder', 'hw', true, 'c2.qti.hevc.encoder.real'],
      ['av1', 'c2.android.av1.encoder', 'sw', false, ''],
      ['h264', 'OMX.google.h264.encoder', '', false, '']
    ]
  )
})

test('a log without the list yields nothing', () => {
  assert.deepEqual(parseVideoEncoders('[server] ERROR: could not push\n'), [])
})

test('the codec types of a device come from its encoders, in a fixed order', () => {
  assert.deepEqual(supportedCodecs([]), [])
  const types = supportedCodecs(parseVideoEncoders(LOG))
  assert.ok(types.includes('h264'))
  assert.deepEqual(types, [...types].sort((a, b) => ['h264', 'h265', 'av1', 'vp8', 'vp9'].indexOf(a) - ['h264', 'h265', 'av1', 'vp8', 'vp9'].indexOf(b)))
})
