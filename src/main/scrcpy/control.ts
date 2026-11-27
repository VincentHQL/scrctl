/** Serializers for the scrcpy control channel messages (see controlmsg.cpp in QtScrcpy). */

const TYPE_INJECT_KEYCODE = 0
const TYPE_INJECT_TEXT = 1
const TYPE_INJECT_TOUCH = 2
const TYPE_SET_DISPLAY_POWER = 10
const TYPE_RESET_VIDEO = 17

export const KEYCODES = {
  home: 3,
  back: 4,
  volumeUp: 24,
  volumeDown: 25,
  power: 26,
  menu: 82,
  appSwitch: 187
} as const

const ACTION_DOWN = 0
const ACTION_UP = 1
const ACTION_MOVE = 2

const POINTER_ID_MOUSE = 0xffffffffffffffffn
const BUTTON_PRIMARY = 1

export function resetVideoMessage(): Buffer {
  return Buffer.from([TYPE_RESET_VIDEO])
}

/** Turns the physical screen of the device on or off while the stream keeps running. */
export function displayPowerMessage(on: boolean): Buffer {
  return Buffer.from([TYPE_SET_DISPLAY_POWER, on ? 1 : 0])
}

export function keycodeMessage(action: 'down' | 'up', keycode: number): Buffer {
  const buf = Buffer.alloc(14)
  buf.writeUInt8(TYPE_INJECT_KEYCODE, 0)
  buf.writeUInt8(action === 'down' ? ACTION_DOWN : ACTION_UP, 1)
  buf.writeInt32BE(keycode, 2)
  buf.writeInt32BE(0, 6) // repeat
  buf.writeInt32BE(0, 10) // meta state
  return buf
}

export function textMessage(text: string): Buffer {
  const body = Buffer.from(text.slice(0, 300), 'utf8')
  const buf = Buffer.alloc(5 + body.length)
  buf.writeUInt8(TYPE_INJECT_TEXT, 0)
  buf.writeUInt32BE(body.length, 1)
  body.copy(buf, 5)
  return buf
}

export function touchMessage(
  action: 'down' | 'move' | 'up',
  x: number,
  y: number,
  screenWidth: number,
  screenHeight: number
): Buffer {
  const buf = Buffer.alloc(32)
  buf.writeUInt8(TYPE_INJECT_TOUCH, 0)
  buf.writeUInt8(action === 'down' ? ACTION_DOWN : action === 'up' ? ACTION_UP : ACTION_MOVE, 1)
  buf.writeBigUInt64BE(POINTER_ID_MOUSE, 2)
  buf.writeInt32BE(Math.round(x), 10)
  buf.writeInt32BE(Math.round(y), 14)
  buf.writeUInt16BE(screenWidth, 18)
  buf.writeUInt16BE(screenHeight, 20)
  buf.writeUInt16BE(action === 'up' ? 0 : 0xffff, 22) // pressure, u16 fixed point
  buf.writeInt32BE(action === 'move' ? 0 : BUTTON_PRIMARY, 24) // action button
  buf.writeInt32BE(action === 'up' ? 0 : BUTTON_PRIMARY, 28) // pressed buttons
  return buf
}
