import assert from 'node:assert/strict'
import { test } from 'node:test'
import { isIPv4, isPort, parseTargets, splitAddress } from '../src/shared/address.ts'

test('isIPv4 / isPort validate their input', () => {
  assert.ok(isIPv4('192.168.1.8'))
  assert.ok(!isIPv4('192.168.1.256'))
  assert.ok(!isIPv4('192.168.1'))
  assert.ok(isPort('5555'))
  assert.ok(!isPort('0'))
  assert.ok(!isPort('70000'))
  assert.ok(!isPort('55a5'))
})

test('splitAddress defaults the port to 5555', () => {
  assert.deepEqual(splitAddress('10.0.0.2'), { host: '10.0.0.2', port: 5555 })
  assert.deepEqual(splitAddress('10.0.0.2:37123'), { host: '10.0.0.2', port: 37123 })
  assert.equal(splitAddress('10.0.0.2:99999'), null)
  assert.equal(splitAddress('phone.local'), null)
})

test('parseTargets handles lists, ranges, duplicates and garbage', () => {
  const result = parseTargets('192.168.1.5\n192.168.1.6:5556, 192.168.1.5 foo 10.0.0.1-3 10.0.0.9-2')
  assert.deepEqual(result.targets, [
    '192.168.1.5:5555',
    '192.168.1.6:5556',
    '10.0.0.1:5555',
    '10.0.0.2:5555',
    '10.0.0.3:5555'
  ])
  assert.deepEqual(result.invalid, ['foo', '10.0.0.9-2'])
})

test('parseTargets caps the number of targets', () => {
  const result = parseTargets('10.0.0.0-255 10.0.1.0-5')
  assert.equal(result.targets.length, 256)
  assert.equal(result.invalid.length, 1)
})
