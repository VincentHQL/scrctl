import { execFile, spawn, type ChildProcess } from 'node:child_process'
import { existsSync } from 'node:fs'
import net from 'node:net'
import { homedir } from 'node:os'
import { delimiter, join } from 'node:path'

let adbPath: string | null = null

/** Same variable the adb client uses to find a non-default server. */
export const ADB_SERVER_PORT = Number(process.env.ANDROID_ADB_SERVER_PORT) || 5037

/** Locates the adb binary. A GUI app on macOS has a minimal PATH, so common SDK locations are probed too. */
export function resolveAdb(): string {
  if (adbPath) return adbPath
  const exe = process.platform === 'win32' ? 'adb.exe' : 'adb'
  const candidates: string[] = []
  if (process.env.ADB_PATH) candidates.push(process.env.ADB_PATH)
  for (const dir of (process.env.PATH ?? '').split(delimiter)) {
    if (dir) candidates.push(join(dir, exe))
  }
  for (const dir of ['/opt/homebrew/bin', '/usr/local/bin']) candidates.push(join(dir, exe))
  const sdkRoots = [
    process.env.ANDROID_HOME,
    process.env.ANDROID_SDK_ROOT,
    join(homedir(), 'Library/Android/sdk'),
    join(homedir(), 'Android/Sdk'),
    join(homedir(), 'AppData/Local/Android/Sdk')
  ]
  for (const root of sdkRoots) {
    if (root) candidates.push(join(root, 'platform-tools', exe))
  }
  adbPath = candidates.find((p) => existsSync(p)) ?? exe
  return adbPath
}

export interface AdbResult {
  code: number
  stdout: string
  stderr: string
}

/** Runs `adb <args>` to completion. Never rejects: failures are reported through `code`. */
export function runAdb(args: string[], timeoutMs = 30_000): Promise<AdbResult> {
  return new Promise((resolve) => {
    execFile(
      resolveAdb(),
      args,
      { timeout: timeoutMs, maxBuffer: 16 * 1024 * 1024, encoding: 'utf8' },
      (error, stdout, stderr) => {
        if (error) {
          const code = typeof error.code === 'number' ? error.code : -1
          resolve({ code, stdout: stdout ?? '', stderr: stderr || error.message })
        } else {
          resolve({ code: 0, stdout, stderr })
        }
      }
    )
  })
}

export function runAdbShell(serial: string, command: string, timeoutMs = 30_000): Promise<AdbResult> {
  return runAdb(['-s', serial, 'shell', command], timeoutMs)
}

export function spawnAdb(args: string[]): ChildProcess {
  return spawn(resolveAdb(), args, { stdio: ['ignore', 'pipe', 'pipe'] })
}

export async function ensureAdbServer(): Promise<boolean> {
  const result = await runAdb(['start-server'], 15_000)
  return result.code === 0
}

export interface AdbListEntry {
  serial: string
  state: string
  model?: string
}

export function parseDeviceList(text: string): AdbListEntry[] {
  const entries: AdbListEntry[] = []
  for (const line of text.split('\n')) {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('List of devices') || trimmed.startsWith('*')) continue
    const parts = trimmed.split(/\s+/)
    if (parts.length < 2) continue
    const [serial, state, ...rest] = parts
    const model = rest.find((p) => p.startsWith('model:'))?.slice('model:'.length)
    entries.push({ serial, state, model: model?.replace(/_/g, ' ') })
  }
  return entries
}

/**
 * Subscribes to the adb server's device list via the smart-socket protocol (`host:track-devices-l`).
 * Reconnects (and restarts the adb server) when the connection drops.
 */
export function trackDevices(onList: (entries: AdbListEntry[]) => void): () => void {
  let stopped = false
  let socket: net.Socket | null = null
  let retryTimer: NodeJS.Timeout | null = null

  const connect = (): void => {
    if (stopped) return
    let buffer = Buffer.alloc(0)
    let ready = false
    const sock = net.connect(ADB_SERVER_PORT, '127.0.0.1')
    socket = sock

    sock.on('connect', () => {
      const cmd = 'host:track-devices-l'
      sock.write(cmd.length.toString(16).padStart(4, '0') + cmd)
    })

    sock.on('data', (chunk: Buffer) => {
      buffer = Buffer.concat([buffer, chunk])
      if (!ready) {
        if (buffer.length < 4) return
        if (buffer.toString('ascii', 0, 4) !== 'OKAY') {
          sock.destroy()
          return
        }
        ready = true
        buffer = buffer.subarray(4)
      }
      for (;;) {
        if (buffer.length < 4) return
        const len = parseInt(buffer.toString('ascii', 0, 4), 16)
        if (Number.isNaN(len)) {
          sock.destroy()
          return
        }
        if (buffer.length < 4 + len) return
        const payload = buffer.toString('utf8', 4, 4 + len)
        buffer = buffer.subarray(4 + len)
        onList(parseDeviceList(payload))
      }
    })

    const scheduleRetry = (): void => {
      if (stopped || retryTimer) return
      retryTimer = setTimeout(async () => {
        retryTimer = null
        await ensureAdbServer()
        connect()
      }, 1500)
    }
    sock.on('error', () => sock.destroy())
    sock.on('close', () => {
      // an empty list tells the UI that everything went away
      if (ready) onList([])
      scheduleRetry()
    })
  }

  void ensureAdbServer().then(connect)

  return () => {
    stopped = true
    if (retryTimer) clearTimeout(retryTimer)
    socket?.destroy()
  }
}
