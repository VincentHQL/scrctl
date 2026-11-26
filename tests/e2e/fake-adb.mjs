#!/usr/bin/env node
/**
 * A fake adb + scrcpy server for exercising the app without devices.
 *
 *   node tests/e2e/fake-adb.mjs serve            # adb server on $ANDROID_ADB_SERVER_PORT (default 5038)
 *   ADB_PATH=tests/e2e/adb ANDROID_ADB_SERVER_PORT=5038 npm run dev
 *
 * `adb forward` starts a fake scrcpy server on the forwarded port that streams a test pattern
 * (encoded with ffmpeg) using the real scrcpy 4.x wire format. Control messages that arrive on
 * the second socket are appended, hex encoded, to $TMPDIR/scrctl-fake/control-<serial>.log.
 */
import { execFileSync, spawn } from 'node:child_process'
import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs'
import net from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const DEVICES = [
  { serial: 'FAKE0001', model: 'Fake_Phone_A', manufacturer: 'Acme', release: '13', sdk: '33', state: 'device' },
  { serial: 'FAKE0002', model: 'Fake_Phone_B', manufacturer: 'Acme', release: '12', sdk: '32', state: 'device' },
  { serial: 'FAKE0003', model: 'Fake_Phone_C', manufacturer: 'Acme', release: '14', sdk: '34', state: 'unauthorized' }
]
const WORK = join(tmpdir(), 'scrctl-fake')
mkdirSync(WORK, { recursive: true })
const H264 = join(WORK, 'pattern.h264')
const WIDTH = 360
const HEIGHT = 640
const FPS = 15

const [, , command, ...args] = process.argv

// --- adb server (smart socket protocol, just track-devices) -----------------------------------
function serveAdb() {
  const port = Number(process.env.ANDROID_ADB_SERVER_PORT) || 5038
  const frame = (text) => Buffer.from(text.length.toString(16).padStart(4, '0') + text)
  net
    .createServer((socket) => {
      socket.on('error', () => {})
      socket.once('data', (data) => {
        const request = data.toString('utf8', 4)
        if (request.startsWith('host:track-devices')) {
          socket.write('OKAY')
          const list = DEVICES.map(
            (d) => `${d.serial}\t${d.state} usb:1-1 product:fake model:${d.model} device:fake transport_id:1`
          ).join('\n')
          socket.write(frame(list + '\n'))
        } else {
          socket.end('FAIL' + frame('unsupported').toString())
        }
      })
    })
    .listen(port, '127.0.0.1', () => console.log(`fake adb server on ${port}`))
}

// --- adb command line --------------------------------------------------------------------------
function cli(argv) {
  let serial = ''
  if (argv[0] === '-s') {
    serial = argv[1]
    argv = argv.slice(2)
  }
  const [cmd, ...rest] = argv
  const device = DEVICES.find((d) => d.serial === serial)
  switch (cmd) {
    case 'start-server':
    case 'push':
    case 'reboot':
    case 'reconnect':
      return process.exit(0)
    case 'connect':
      console.log(`connected to ${rest[0]}`)
      return process.exit(0)
    case 'pair':
      console.log(`Successfully paired to ${rest[0]} [guid=adb-fake]`)
      return process.exit(0)
    case 'mdns':
      console.log('List of discovered mdns services')
      console.log('adb-FAKE0004-abc123\t_adb-tls-connect._tcp\t192.168.1.51:37123')
      console.log('adb-FAKE0005-def456\t_adb-tls-connect._tcp\t192.168.1.52:40001')
      return process.exit(0)
    case 'install':
    case 'uninstall':
      console.log('Success')
      return process.exit(0)
    case 'forward': {
      if (rest[0] === '--remove') return process.exit(0)
      const port = Number(String(rest[0]).replace('tcp:', ''))
      const child = spawn(process.execPath, [new URL(import.meta.url).pathname, 'stream', String(port), serial], {
        detached: true,
        stdio: 'ignore'
      })
      child.unref()
      return process.exit(0)
    }
    case 'shell': {
      const text = rest.join(' ')
      if (text.includes('getprop')) {
        console.log([device?.manufacturer, device?.model.replace(/_/g, ' '), device?.release, device?.sdk].join('\n'))
        return process.exit(0)
      }
      if (text.includes('app_process')) {
        // the scrcpy server process: lives until adb kills it
        setInterval(() => {}, 1 << 30)
        return
      }
      return process.exit(0)
    }
    default:
      console.error(`fake adb: unsupported command ${cmd}`)
      return process.exit(1)
  }
}

// --- fake scrcpy server -------------------------------------------------------------------------
function ensurePattern() {
  if (existsSync(H264)) return
  execFileSync(
    'ffmpeg',
    [
      '-y', '-loglevel', 'error',
      '-f', 'lavfi', '-i', `testsrc2=size=${WIDTH}x${HEIGHT}:rate=${FPS}`,
      '-t', '6', '-c:v', 'libx264', '-profile:v', 'baseline', '-pix_fmt', 'yuv420p',
      '-g', String(FPS), '-bf', '0',
      '-x264-params', 'slices=1:repeat-headers=1:aud=0',
      '-f', 'h264', H264
    ],
    { stdio: 'inherit' }
  )
}

function splitNals(data) {
  const starts = []
  for (let i = 0; i + 3 < data.length; i++) {
    if (data[i] === 0 && data[i + 1] === 0) {
      if (data[i + 2] === 1) {
        starts.push([i, 3])
        i += 2
      } else if (data[i + 2] === 0 && data[i + 3] === 1) {
        starts.push([i, 4])
        i += 3
      }
    }
  }
  return starts.map(([pos, len], idx) => data.subarray(pos + len, idx + 1 < starts.length ? starts[idx + 1][0] : data.length))
}

function join4(nals) {
  return Buffer.concat(nals.flatMap((n) => [Buffer.from([0, 0, 0, 1]), n]))
}

/** Splits the raw stream into: config (SPS+PPS) and frames [{ key, data }]. */
function loadPattern() {
  ensurePattern()
  const nals = splitNals(readFileSync(H264))
  let config = null
  const frames = []
  let pending = []
  for (const nal of nals) {
    const type = nal[0] & 0x1f
    if (type === 7 || type === 8) {
      if (!config) config = []
      if (config.length < 2) config.push(nal)
      continue
    }
    pending.push(nal)
    if (type === 1 || type === 5) {
      frames.push({ key: type === 5, data: join4(pending) })
      pending = []
    }
  }
  return { config: join4(config), frames }
}

function packet(flagsHigh, pts, payload) {
  const header = Buffer.alloc(12)
  header.writeUInt32BE(flagsHigh >>> 0, 0)
  header.writeUInt32BE(pts % 0x100000000, 4)
  header.writeUInt32BE(payload.length, 8)
  return Buffer.concat([header, payload])
}

function serveStream(port, serial) {
  const { config, frames } = loadPattern()
  const log = join(WORK, `control-${serial}.log`)
  let connections = 0
  const server = net.createServer((socket) => {
    socket.on('error', () => {})
    connections++
    if (connections === 2) {
      socket.on('data', (data) => appendFileSync(log, data.toString('hex') + '\n'))
      socket.on('data', (data) => {
        if (data[0] === 17) resend = true
      })
      return
    }
    if (connections > 2) return socket.destroy()

    const name = Buffer.alloc(64)
    name.write(serial)
    const session = Buffer.alloc(12)
    session.writeUInt32BE(0x80000000, 0)
    session.writeUInt32BE(WIDTH, 4)
    session.writeUInt32BE(HEIGHT, 8)
    socket.write(Buffer.concat([Buffer.from([0]), name, Buffer.from('h264'), session]))
    socket.write(packet(0x40000000, 0, config))

    let index = 0
    let pts = 0
    const timer = setInterval(() => {
      if (resend) {
        // RESET_VIDEO: new config and a key frame
        resend = false
        index = 0
        socket.write(packet(0x40000000, 0, config))
      }
      const frame = frames[index]
      socket.write(packet(frame.key ? 0x20000000 : 0, pts, frame.data))
      index = (index + 1) % frames.length
      pts += Math.round(1_000_000 / FPS)
    }, 1000 / FPS)
    socket.on('close', () => {
      clearInterval(timer)
      server.close()
      process.exit(0)
    })
  })
  let resend = false
  server.listen(port, '127.0.0.1')
  // never outlive a forgotten session
  setTimeout(() => process.exit(0), 10 * 60_000).unref()
}

if (command === 'serve') serveAdb()
else if (command === 'stream') serveStream(Number(args[0]), args[1])
else cli([command, ...args])
