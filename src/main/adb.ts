import { execFile, execFileSync, spawn, type ChildProcess } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import net from 'node:net'
import { homedir } from 'node:os'
import { delimiter, dirname, join } from 'node:path'
import { app } from 'electron'
import {
  adbServerArgs,
  DEFAULT_ADB_CONFIG,
  effectiveServer,
  parseAdbConfig,
  type AdbConfig,
  type AdbConfigResult,
  type AdbInfo,
  type AdbServer,
  type AdbSource,
  type AdbTestResult
} from '../shared/adb'

export type { AdbSource } from '../shared/adb'

let adbPath: string | null = null
let adbSource: AdbSource = 'fallback'

// --- configuration (executable and adb server) ---------------------------------------------------

let config: AdbConfig = { ...DEFAULT_ADB_CONFIG }
let configFile: string | null = null
const configListeners = new Set<() => void>()

/** Loads the saved adb config; an unreadable or invalid file means defaults. */
export function initAdbConfig(file: string | null): void {
  configFile = file
  if (!file) return
  try {
    const parsed = parseAdbConfig(JSON.parse(readFileSync(file, 'utf8')))
    if ('config' in parsed) config = parsed.config
  } catch {
    // first run, or a damaged file
  }
  adbPath = null
}

export function getAdbConfig(): AdbConfig {
  return { ...config }
}

/** The adb server in use, with the defaults (and ANDROID_ADB_SERVER_* variables) filled in. */
export function adbServer(source: AdbConfig = config): AdbServer {
  return effectiveServer(source, process.env)
}

/** Where to connect to reach the server: `localhost` is spelled out because adb listens on IPv4 only. */
function serverHost(server: AdbServer): string {
  return server.host.toLowerCase() === 'localhost' ? '127.0.0.1' : server.host
}

/** Validates and applies a new config, saves it, and tells the listeners (they reconnect). */
export function setAdbConfig(raw: unknown): AdbConfigResult {
  const parsed = parseAdbConfig(raw)
  if ('error' in parsed) return { ok: false, error: parsed.error }
  const next = parsed.config
  if (next.path) {
    try {
      if (!statSync(next.path).isFile()) return { ok: false, error: 'invalidPath' }
    } catch {
      return { ok: false, error: 'invalidPath' }
    }
  }
  const changed = next.path !== config.path || next.host !== config.host || next.port !== config.port
  config = next
  adbPath = null
  if (configFile) {
    try {
      mkdirSync(dirname(configFile), { recursive: true })
      writeFileSync(configFile, JSON.stringify(config, null, 2), 'utf8')
    } catch {
      // not remembered: the config still applies until the app quits
    }
  }
  if (changed) for (const listener of configListeners) listener()
  return { ok: true, info: adbInfo() }
}

/** Called after the executable or the server changed. */
export function onAdbConfigChange(listener: () => void): () => void {
  configListeners.add(listener)
  return () => configListeners.delete(listener)
}

const ADB_EXE = process.platform === 'win32' ? 'adb.exe' : 'adb'

/** The adb shipped with the app (see scripts/fetch-platform-tools.mjs). */
function bundledAdb(): string {
  return app.isPackaged
    ? join(process.resourcesPath, 'platform-tools', ADB_EXE)
    : join(app.getAppPath(), 'resources', 'platform-tools', process.platform, ADB_EXE)
}

/**
 * A GUI app started from Finder / the Dock does not inherit the PATH set up in ~/.zshrc, so "not on PATH"
 * can just mean "not on the GUI's PATH". Ask the user's login shell before falling back to the bundled adb.
 */
function adbFromLoginShell(): string | null {
  if (process.platform === 'win32') return null
  try {
    const shell = process.env.SHELL || '/bin/sh'
    const out = execFileSync(shell, ['-ilc', 'command -v adb'], {
      encoding: 'utf8',
      timeout: 3000,
      stdio: ['ignore', 'pipe', 'ignore']
    })
    const found = out.split('\n').map((l) => l.trim()).filter(Boolean).pop()
    return found && found.startsWith('/') && existsSync(found) ? found : null
  } catch {
    return null
  }
}

let loginShellAdb: string | null | undefined

/**
 * Locates the adb binary. Order: the path set in the settings, ADB_PATH, PATH, ANDROID_HOME / ANDROID_SDK_ROOT,
 * common install locations, the user's login-shell PATH, and finally the adb bundled with the app. A system adb
 * is preferred so that we do not restart an adb server of a different version that other tools are using.
 * A path from the settings that no longer exists is skipped instead of failing every adb call.
 */
function detectAdb(customPath: string): { path: string; source: AdbSource } {
  if (customPath && existsSync(customPath)) return { path: customPath, source: 'custom' }

  const groups: Array<[AdbSource, Array<string | undefined>]> = [
    ['env', [process.env.ADB_PATH]],
    ['path', (process.env.PATH ?? '').split(delimiter).map((dir) => (dir ? join(dir, ADB_EXE) : undefined))],
    [
      'sdk',
      [process.env.ANDROID_HOME, process.env.ANDROID_SDK_ROOT].map((root) =>
        root ? join(root, 'platform-tools', ADB_EXE) : undefined
      )
    ],
    [
      'system',
      [
        join('/opt/homebrew/bin', ADB_EXE),
        join('/usr/local/bin', ADB_EXE),
        join(homedir(), 'Library/Android/sdk/platform-tools', ADB_EXE),
        join(homedir(), 'Android/Sdk/platform-tools', ADB_EXE),
        join(homedir(), 'AppData/Local/Android/Sdk/platform-tools', ADB_EXE)
      ]
    ]
  ]
  for (const [source, paths] of groups) {
    const found = paths.find((p) => p && existsSync(p))
    if (found) return { path: found, source }
  }

  // asking the shell is slow, so it is done once
  if (loginShellAdb === undefined) loginShellAdb = adbFromLoginShell()
  if (loginShellAdb && existsSync(loginShellAdb)) return { path: loginShellAdb, source: 'path' }

  const bundled = bundledAdb()
  if (existsSync(bundled)) {
    // some archivers drop the execute bit when the app is repackaged
    if (process.platform !== 'win32') {
      try {
        chmodSync(bundled, 0o755)
      } catch {
        // read-only install location: assume the bit is already set
      }
    }
    return { path: bundled, source: 'bundled' }
  }
  return { path: ADB_EXE, source: 'fallback' }
}

export function resolveAdb(): string {
  if (adbPath) return adbPath
  const found = detectAdb(config.path)
  adbPath = found.path
  adbSource = found.source
  console.log(`[adb] using ${found.path} (${found.source})`)
  return adbPath
}

/** Which adb is in use, where it came from, and which adb server it talks to (resolves it first if needed). */
export function adbInfo(): AdbInfo {
  return { path: resolveAdb(), source: adbSource, ...adbServer() }
}

export interface AdbResult {
  code: number
  stdout: string
  stderr: string
}

export interface AdbBufferResult {
  code: number
  stdout: Buffer
  stderr: string
}

/** Runs `adb <args>` to completion. Never rejects: failures are reported through `code`. */
export function runAdb(args: string[], timeoutMs = 30_000): Promise<AdbResult> {
  return new Promise((resolve) => {
    execFile(
      resolveAdb(),
      [...adbServerArgs(config), ...args],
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

/** Like `runAdb`, but keeps stdout as raw bytes (for PNG screenshots and the like). */
export function runAdbBuffer(args: string[], timeoutMs = 30_000): Promise<AdbBufferResult> {
  return new Promise((resolve) => {
    execFile(
      resolveAdb(),
      [...adbServerArgs(config), ...args],
      { timeout: timeoutMs, maxBuffer: 32 * 1024 * 1024, encoding: 'buffer' },
      (error, stdout, stderr) => {
        const out = Buffer.isBuffer(stdout) ? stdout : Buffer.from(stdout ?? '')
        const errText = Buffer.isBuffer(stderr) ? stderr.toString('utf8') : String(stderr ?? '')
        if (error) {
          const code = typeof error.code === 'number' ? error.code : -1
          resolve({ code, stdout: out, stderr: errText || error.message })
        } else {
          resolve({ code: 0, stdout: out, stderr: errText })
        }
      }
    )
  })
}

/** PNG bytes from `adb exec-out screencap -p`. Rejects when adb fails or the payload is empty. */
export async function captureScreenshot(serial: string, timeoutMs = 30_000): Promise<Buffer> {
  const result = await runAdbBuffer(['-s', serial, 'exec-out', 'screencap', '-p'], timeoutMs)
  if (result.code !== 0) {
    throw new Error(result.stderr.trim() || `screencap failed (${result.code})`)
  }
  if (result.stdout.length < 8 || result.stdout[0] !== 0x89 || result.stdout[1] !== 0x50) {
    throw new Error(result.stderr.trim() || 'screencap did not return a PNG')
  }
  return result.stdout
}

export function runAdbShell(serial: string, command: string, timeoutMs = 30_000): Promise<AdbResult> {
  return runAdb(['-s', serial, 'shell', command], timeoutMs)
}

export function spawnAdb(args: string[]): ChildProcess {
  return spawn(resolveAdb(), [...adbServerArgs(config), ...args], { stdio: ['ignore', 'pipe', 'pipe'] })
}

export async function ensureAdbServer(): Promise<boolean> {
  // a server on another machine cannot be started from here: it is either there or it is not
  if (!adbServer().local) return true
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
    const server = adbServer()
    const sock = net.connect(server.port, serverHost(server))
    socket = sock
    // an unreachable remote server would otherwise hang until the operating system gives up
    sock.setTimeout(8000, () => {
      if (!ready) sock.destroy()
    })

    sock.on('connect', () => {
      // a remote server that vanished (network change, sleep) never closes the socket by itself
      sock.setKeepAlive(true, 10_000)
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
        sock.setTimeout(0)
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
        if (!stopped) onList(parseDeviceList(payload))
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
      // an empty list tells the UI that everything went away; a tracker that was stopped (the adb server was
      // switched) must stay silent, or it would wipe the list of the new one
      if (ready && !stopped) onList([])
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

// --- adb smart socket ----------------------------------------------------------------------------
// The adb server speaks a small text protocol: a 4 digit hex length, then the request; it answers OKAY
// or FAIL + length + message. It is used to ask a server a question without any adb executable, and to
// reach a device socket through a server on another machine, where `adb forward` cannot be used (the
// forwarded port would open on the remote machine).

const smartRequest = (text: string): Buffer => Buffer.from(text.length.toString(16).padStart(4, '0') + text, 'utf8')

/**
 * Connects to an adb server and sends the requests one after the other, each after the OKAY of the
 * previous one. Resolves with the connected socket and the bytes that followed the last OKAY.
 */
function smartConnect(
  server: AdbServer,
  requests: string[],
  timeoutMs: number
): Promise<{ socket: net.Socket; rest: Buffer }> {
  return new Promise((resolve, reject) => {
    const socket = net.connect(server.port, serverHost(server))
    let buffer = Buffer.alloc(0)
    let sent = 0
    let answered = 0

    const cleanup = (): void => {
      clearTimeout(timer)
      socket.off('data', onData)
      socket.off('error', fail)
      socket.off('close', onClose)
      socket.pause()
    }
    const fail = (error: Error): void => {
      cleanup()
      socket.destroy()
      reject(error)
    }
    const onClose = (): void => fail(new Error('closed'))
    const timer = setTimeout(() => fail(Object.assign(new Error('timeout'), { code: 'timeout' })), timeoutMs)
    const sendNext = (): void => {
      socket.write(smartRequest(requests[sent++]))
    }

    function onData(chunk: Buffer): void {
      buffer = Buffer.concat([buffer, chunk])
      for (;;) {
        if (buffer.length < 4) return
        const status = buffer.toString('ascii', 0, 4)
        if (status === 'OKAY') {
          buffer = buffer.subarray(4)
          answered++
          if (answered === requests.length) {
            cleanup()
            resolve({ socket, rest: buffer })
            return
          }
          sendNext()
        } else if (status === 'FAIL') {
          if (buffer.length < 8) return
          const length = parseInt(buffer.toString('ascii', 4, 8), 16)
          if (Number.isNaN(length)) return fail(new Error('bad reply'))
          if (buffer.length < 8 + length) return
          return fail(new Error(buffer.toString('utf8', 8, 8 + length) || 'FAIL'))
        } else {
          return fail(new Error('bad reply'))
        }
      }
    }

    socket.on('data', onData)
    socket.on('error', fail)
    socket.on('close', onClose)
    socket.once('connect', sendNext)
  })
}

/**
 * A stream to a service of a device (`localabstract:name`, ...) through the adb server, like a socket
 * that `adb forward` would have opened, but also working when the server is on another machine.
 * The socket is paused so that nothing is lost before the caller is listening: attach the `data`
 * listener, then call `socket.resume()`.
 */
export async function openDeviceStream(serial: string, service: string, timeoutMs = 5000): Promise<net.Socket> {
  const { socket, rest } = await smartConnect(adbServer(), [`host:transport:${serial}`, service], timeoutMs)
  if (rest.length) socket.unshift(rest)
  return socket
}

/** Asks the adb server a length-prefixed question (`host:version`, `host:devices`, ...). */
async function queryServer(server: AdbServer, service: string, timeoutMs: number): Promise<string> {
  const { socket, rest } = await smartConnect(server, [service], timeoutMs)
  return new Promise((resolve, reject) => {
    let buffer = Buffer.from(rest)
    const done = (error: Error | null, text = ''): void => {
      clearTimeout(timer)
      socket.destroy()
      if (error) reject(error)
      else resolve(text)
    }
    const timer = setTimeout(() => done(Object.assign(new Error('timeout'), { code: 'timeout' })), timeoutMs)
    const check = (): void => {
      if (buffer.length < 4) return
      const length = parseInt(buffer.toString('ascii', 0, 4), 16)
      if (Number.isNaN(length)) return done(new Error('bad reply'))
      if (buffer.length >= 4 + length) done(null, buffer.toString('utf8', 4, 4 + length))
    }
    socket.on('data', (chunk: Buffer) => {
      buffer = Buffer.concat([buffer, chunk])
      check()
    })
    socket.on('error', (error) => done(error))
    socket.on('close', () => done(new Error('closed')))
    check()
  })
}

/** Whether the adb server in use answers. */
export async function adbServerReachable(): Promise<boolean> {
  try {
    await queryServer(adbServer(), 'host:version', 3000)
    return true
  } catch {
    return false
  }
}

/** Reachability of the adb server of `source` (the saved config by default) and the adb executable in use. */
export async function testAdbServer(source: AdbConfig = config): Promise<AdbTestResult> {
  const server = adbServer(source)
  // the executable of the config under test is detected without making it the active one
  const { path: adbExe, source: exeSource } = detectAdb(source.path)

  const started = Date.now()
  const result: AdbTestResult = {
    ok: false,
    host: server.host,
    port: server.port,
    local: server.local,
    ms: 0,
    adbPath: adbExe,
    adbSource: exeSource
  }
  try {
    const version = await queryServer(server, 'host:version', 5000)
    result.ok = true
    result.protocol = parseInt(version, 16) || undefined
    result.ms = Date.now() - started
    const list = await queryServer(server, 'host:devices', 5000).catch(() => null)
    if (list !== null) result.devices = list.split('\n').filter((line) => line.trim()).length
  } catch (error) {
    result.ms = Date.now() - started
    const code = (error as NodeJS.ErrnoException).code
    result.error = code ?? (error as Error).message
  }
  result.adbVersion = await new Promise<string | undefined>((resolve) => {
    execFile(adbExe, ['version'], { timeout: 5000, encoding: 'utf8' }, (error, stdout) => {
      resolve(error ? undefined : stdout.split('\n')[0]?.trim() || undefined)
    })
  })
  return result
}

/** `adb kill-server` + `start-server` of the local server; a remote server is left alone. */
export async function restartAdbServer(): Promise<boolean> {
  if (!adbServer().local) return false
  await runAdb(['kill-server'], 10_000)
  return ensureAdbServer()
}
