import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
  CompanionFrameType,
  encodeFrame,
  encodeJsonFrame,
  isCompanionRole
} from '../src/shared/companion.ts'

describe('companion protocol', () => {
  it('encodes length-prefixed frames', () => {
    const frame = encodeFrame(CompanionFrameType.Hello, Buffer.from('hi'))
    assert.equal(frame.readUInt32BE(0), 1 + 2)
    assert.equal(frame.readUInt8(4), CompanionFrameType.Hello)
    assert.equal(frame.subarray(5).toString('utf8'), 'hi')
  })

  it('encodes hello json with role', () => {
    const frame = encodeJsonFrame(CompanionFrameType.HelloOk, {
      ok: true,
      serial: 'abc',
      role: 'video'
    })
    const json = JSON.parse(frame.subarray(5).toString('utf8'))
    assert.equal(json.ok, true)
    assert.equal(json.serial, 'abc')
    assert.equal(json.role, 'video')
  })

  it('validates companion roles', () => {
    assert.equal(isCompanionRole('video'), true)
    assert.equal(isCompanionRole('control'), true)
    assert.equal(isCompanionRole('audio'), false)
    assert.equal(isCompanionRole(undefined), false)
  })
})
