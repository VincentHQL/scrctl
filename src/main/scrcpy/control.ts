/** Serializers for the scrcpy control channel messages (see controlmsg.cpp in QtScrcpy). */

const TYPE_INJECT_KEYCODE = 0
const TYPE_INJECT_TEXT = 1
const TYPE_INJECT_TOUCH = 2
const TYPE_SET_DISPLAY_POWER = 10
const TYPE_START_APP = 16
const TYPE_RESET_VIDEO = 17
const TYPE_LIST_APPS = 23 // scrctl extension, see Controller.listApps in the scrcpy server
const TYPE_GET_TIME = 24 // scrctl extension: clock sync for end-to-end latency

export const KEYCODES = {
  home: 3,
  back: 4,
  volumeUp: 24,
  volumeDown: 25,
  power: 26,
  menu: 82,
  appSwitch: 187,
  enter: 66,
  backspace: 67, // KEYCODE_DEL: deletes the character before the cursor
  delete: 112, // KEYCODE_FORWARD_DEL
  tab: 61,
  dpadUp: 19,
  dpadDown: 20,
  dpadLeft: 21,
  dpadRight: 22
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
  screenHeight: number,
  pointerId: number = -1
): Buffer {
  const buf = Buffer.alloc(32)
  buf.writeUInt8(TYPE_INJECT_TOUCH, 0)
  buf.writeUInt8(action === 'down' ? ACTION_DOWN : action === 'up' ? ACTION_UP : ACTION_MOVE, 1)
  const id = pointerId === -1 ? POINTER_ID_MOUSE : BigInt(pointerId)
  const isMouse = id === POINTER_ID_MOUSE
  buf.writeBigUInt64BE(id, 2)
  buf.writeInt32BE(Math.round(x), 10)
  buf.writeInt32BE(Math.round(y), 14)
  buf.writeUInt16BE(screenWidth, 18)
  buf.writeUInt16BE(screenHeight, 20)
  buf.writeUInt16BE(action === 'up' ? 0 : 0xffff, 22) // pressure, u16 fixed point
  // Mouse keeps primary button; finger/touchscreen uses buttons=0.
  const button = isMouse && action !== 'move' ? BUTTON_PRIMARY : 0
  const buttons = isMouse && action !== 'up' ? BUTTON_PRIMARY : 0
  buf.writeInt32BE(button, 24) // action button
  buf.writeInt32BE(buttons, 28) // pressed buttons
  return buf
}

/** UTF-8 of `text` cut to at most `max` bytes without splitting a character. */
function utf8Prefix(text: string, max: number): Buffer {
  const raw = Buffer.from(text, 'utf8')
  if (raw.length <= max) return raw
  let end = max
  // a continuation byte (10xxxxxx) at the cut means the character would be split
  while (end > 0 && (raw[end] & 0xc0) === 0x80) end--
  return raw.subarray(0, end)
}

/** Starts an app by package name; a leading `+` force-stops it first, a leading `?` searches by name. */
export function startAppMessage(name: string): Buffer {
  const body = utf8Prefix(name, 255)
  return Buffer.concat([Buffer.from([TYPE_START_APP, body.length]), body])
}

export interface ListAppsRequest {
  requestId: number
  includeSystem: boolean
  /** list the launchable apps again; otherwise the device reuses the list of the previous request */
  refresh: boolean
  withIcons: boolean
  offset: number
  limit: number
  query: string
}

/** One page of the apps of the device: the names come first, then (with icons) one message per icon. */
export function listAppsMessage(req: ListAppsRequest): Buffer {
  const query = utf8Prefix(req.query, 255)
  const buf = Buffer.alloc(11 + query.length)
  buf.writeUInt8(TYPE_LIST_APPS, 0)
  buf.writeInt32BE(req.requestId, 1)
  buf.writeUInt8((req.includeSystem ? 1 : 0) | (req.refresh ? 2 : 0) | (req.withIcons ? 4 : 0), 5)
  buf.writeUInt16BE(req.offset, 6)
  buf.writeUInt16BE(req.limit, 8)
  buf.writeUInt8(query.length, 10)
  query.copy(buf, 11)
  return buf
}

/** Ask the device for its monotonic time (µs); {@code clientSendUs} is echoed in the TIME reply. */
export function getTimeMessage(clientSendUs: bigint): Buffer {
  const buf = Buffer.alloc(9)
  buf.writeUInt8(TYPE_GET_TIME, 0)
  buf.writeBigUInt64BE(clientSendUs, 1)
  return buf
}
