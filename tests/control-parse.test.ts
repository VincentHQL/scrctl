import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { keycodeMessage, textMessage, touchMessage } from '../src/main/scrcpy/control.ts'
import { ControlInjectParser } from '../src/main/scrcpy/controlParse.ts'

describe('ControlInjectParser', () => {
  it('parses touch into normalized coords', () => {
    const parser = new ControlInjectParser()
    const down = touchMessage('down', 100, 200, 1000, 2000)
    const events = parser.push(down)
    assert.equal(events.length, 1)
    assert.deepEqual(events[0], { type: 'touch', action: 'down', x: 0.1, y: 0.1, pointerId: -1 })
  })

  it('preserves finger pointerId for multi-touch mirror', () => {
    const parser = new ControlInjectParser()
    const down = touchMessage('down', 100, 200, 1000, 2000, 2)
    const events = parser.push(down)
    assert.equal(events.length, 1)
    assert.deepEqual(events[0], { type: 'touch', action: 'down', x: 0.1, y: 0.1, pointerId: 2 })
  })

  it('emits one key event on down only', () => {
    const parser = new ControlInjectParser()
    const events = [
      ...parser.push(keycodeMessage('down', 4)),
      ...parser.push(keycodeMessage('up', 4))
    ]
    assert.equal(events.length, 1)
    assert.deepEqual(events[0], { type: 'key', key: 'back' })
  })

  it('parses text inject', () => {
    const parser = new ControlInjectParser()
    const events = parser.push(textMessage('hi'))
    assert.equal(events.length, 1)
    assert.deepEqual(events[0], { type: 'text', text: 'hi' })
  })

  it('handles chunked frames', () => {
    const parser = new ControlInjectParser()
    const msg = touchMessage('up', 500, 1000, 1000, 2000)
    assert.equal(parser.push(msg.subarray(0, 10)).length, 0)
    const events = parser.push(msg.subarray(10))
    assert.equal(events.length, 1)
    assert.deepEqual(events[0], { type: 'touch', action: 'up', x: 0.5, y: 0.5, pointerId: -1 })
  })
})
