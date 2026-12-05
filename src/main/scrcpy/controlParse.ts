/**
 * Parses inbound scrcpy control inject messages (phone → device) into ControlEvents
 * so companion input can be mirrored under desktop group sync.
 *
 * Framing matches control.ts / Android ControlMessageEncoder. Unknown or corrupt
 * types reset the buffer; the raw pipe is unaffected (this parser is side-channel only).
 */

import type { ControlEvent } from '../../shared/types'

const TYPE_INJECT_KEYCODE = 0
const TYPE_INJECT_TEXT = 1
const TYPE_INJECT_TOUCH = 2
const TYPE_GET_CLIPBOARD = 8
const TYPE_SET_CLIPBOARD = 9
const TYPE_RESET_VIDEO = 17

const ACTION_DOWN = 0
const ACTION_UP = 1
const ACTION_MOVE = 2

/** Same codes as control.ts KEYCODES — kept local so node --test needs no package resolution. */
const KEY_BY_CODE = new Map<number, Extract<ControlEvent, { type: 'key' }>['key']>([
  [3, 'home'],
  [4, 'back'],
  [24, 'volumeUp'],
  [25, 'volumeDown'],
  [26, 'power'],
  [82, 'menu'],
  [187, 'appSwitch'],
  [66, 'enter'],
  [67, 'backspace'],
  [112, 'delete'],
  [61, 'tab'],
  [19, 'dpadUp'],
  [20, 'dpadDown'],
  [21, 'dpadLeft'],
  [22, 'dpadRight']
])

/** Incremental parser for scrcpy control inject bytes. */
export class ControlInjectParser {
  private rest: Buffer = Buffer.alloc(0)

  push(chunk: Buffer): ControlEvent[] {
    if (!chunk.length) return []
    this.rest = this.rest.length ? Buffer.concat([this.rest, chunk]) : chunk
    const out: ControlEvent[] = []
    for (;;) {
      const next = this.tryOne()
      if (next === 'need') break
      if (next === 'reset') {
        this.rest = Buffer.alloc(0)
        break
      }
      if (next) out.push(next)
    }
    return out
  }

  reset(): void {
    this.rest = Buffer.alloc(0)
  }

  private tryOne(): ControlEvent | 'need' | 'reset' | null {
    if (!this.rest.length) return 'need'
    const type = this.rest[0]
    switch (type) {
      case TYPE_INJECT_KEYCODE:
        return this.parseKeycode()
      case TYPE_INJECT_TEXT:
        return this.parseText()
      case TYPE_INJECT_TOUCH:
        return this.parseTouch()
      case TYPE_GET_CLIPBOARD:
        if (this.rest.length < 2) return 'need'
        this.rest = this.rest.subarray(2)
        return null
      case TYPE_SET_CLIPBOARD:
        return this.skipSetClipboard()
      case TYPE_RESET_VIDEO:
        this.rest = this.rest.subarray(1)
        return null
      default:
        return 'reset'
    }
  }

  private parseKeycode(): ControlEvent | 'need' | null {
    if (this.rest.length < 14) return 'need'
    const action = this.rest[1]
    const keycode = this.rest.readInt32BE(2)
    this.rest = this.rest.subarray(14)
    // Phone sends down+up; ControlEvent.key expands to both — emit once on down.
    if (action !== ACTION_DOWN) return null
    const key = KEY_BY_CODE.get(keycode)
    if (!key) return null
    return { type: 'key', key }
  }

  private parseText(): ControlEvent | 'need' | 'reset' | null {
    if (this.rest.length < 5) return 'need'
    const len = this.rest.readUInt32BE(1)
    if (len > 300) return 'reset'
    if (this.rest.length < 5 + len) return 'need'
    const text = this.rest.subarray(5, 5 + len).toString('utf8')
    this.rest = this.rest.subarray(5 + len)
    if (!text) return null
    return { type: 'text', text }
  }

  private parseTouch(): ControlEvent | 'need' | null {
    if (this.rest.length < 32) return 'need'
    const actionByte = this.rest[1]
    const pointerIdRaw = this.rest.readBigUInt64BE(2)
    const xPx = this.rest.readInt32BE(10)
    const yPx = this.rest.readInt32BE(14)
    const w = this.rest.readUInt16BE(18)
    const h = this.rest.readUInt16BE(20)
    this.rest = this.rest.subarray(32)
    if (w <= 0 || h <= 0) return null
    const action =
      actionByte === ACTION_DOWN ? 'down' : actionByte === ACTION_UP ? 'up' : actionByte === ACTION_MOVE ? 'move' : null
    if (!action) return null
    // Mouse is 0xffffffffffffffff; finger ids are small integers from the phone.
    const pointerId = pointerIdRaw === 0xffffffffffffffffn ? -1 : Number(pointerIdRaw)
    return {
      type: 'touch',
      action,
      x: Math.min(1, Math.max(0, xPx / w)),
      y: Math.min(1, Math.max(0, yPx / h)),
      pointerId
    }
  }

  private skipSetClipboard(): 'need' | 'reset' | null {
    // type(1) + sequence(8) + paste(1) + length(4) + body
    if (this.rest.length < 14) return 'need'
    const len = this.rest.readUInt32BE(10)
    if (len < 0 || len > 1 << 18) return 'reset'
    if (this.rest.length < 14 + len) return 'need'
    this.rest = this.rest.subarray(14 + len)
    return null
  }
}
