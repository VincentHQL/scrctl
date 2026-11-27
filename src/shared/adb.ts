/**
 * How the app talks to adb: which executable it runs and which adb server it uses (`adb -H host -P port`).
 * Empty / 0 mean "use the default": the host of ANDROID_ADB_SERVER_ADDRESS (else this machine) and the port
 * of ANDROID_ADB_SERVER_PORT (else 5037), exactly like the adb client itself.
 */
export interface AdbConfig {
  /** adb executable chosen by the user; empty = detect (or use the bundled one) */
  path: string
  /** adb server host (`-H`); empty = default */
  host: string
  /** adb server port (`-P`); 0 = default */
  port: number
}

export const DEFAULT_ADB_CONFIG: AdbConfig = { path: '', host: '', port: 0 }

export const DEFAULT_ADB_HOST = '127.0.0.1'
export const DEFAULT_ADB_SERVER_PORT = 5037

/** where the adb executable in use came from */
export type AdbSource = 'custom' | 'env' | 'path' | 'sdk' | 'system' | 'bundled' | 'fallback'

/** The adb server the app talks to, after the defaults are filled in. */
export interface AdbServer {
  host: string
  port: number
  /** the server runs on this machine, so the app may start it and use `adb forward` */
  local: boolean
}

export interface AdbInfo extends AdbServer {
  path: string
  source: AdbSource
}

export interface AdbTestResult {
  /** the adb server answered */
  ok: boolean
  host: string
  port: number
  local: boolean
  /** round trip of the connection and the version query */
  ms: number
  /** why the server could not be reached: an error code like ECONNREFUSED, or `timeout` */
  error?: string
  /** protocol version the server reports (41 for 1.0.41) */
  protocol?: number
  /** devices the server lists, whatever their state */
  devices?: number
  /** the adb executable the app would run */
  adbPath: string
  adbSource: AdbSource
  /** first line of `adb version` of that executable */
  adbVersion?: string
}

/** Why a config was refused; the page turns the code into a message in the current language. */
export type AdbConfigError = 'invalidHost' | 'invalidPort' | 'invalidPath'

export type AdbConfigResult = { ok: true; info: AdbInfo } | { ok: false; error: AdbConfigError }

export type AdbTestOutcome = { ok: true; result: AdbTestResult } | { ok: false; error: AdbConfigError }

/** host names, IPv4 and plain IPv6 addresses; nothing that could be read as an option (no leading `-`) */
const HOST_RE = /^[A-Za-z0-9_][A-Za-z0-9_.:-]*$/

const LOCAL_HOSTS = new Set(['', 'localhost', '::1', '0.0.0.0', '127.0.0.1'])

export function isLocalHost(host: string): boolean {
  const name = host.trim().toLowerCase()
  return LOCAL_HOSTS.has(name) || /^127(\.\d{1,3}){3}$/.test(name)
}

/** Cleans up a config coming from the page or from disk; null when it is not valid. */
export function parseAdbConfig(raw: unknown): { config: AdbConfig } | { error: AdbConfigError } {
  const value = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const host = typeof value.host === 'string' ? value.host.trim() : ''
  if (host && (host.length > 253 || !HOST_RE.test(host))) return { error: 'invalidHost' }

  let port = 0
  if (value.port !== undefined && value.port !== null && value.port !== '' && value.port !== 0) {
    // typed text must be plain digits: Number() would also take 0x10, 1e3 and the like
    const text = String(value.port).trim()
    port = typeof value.port === 'number' ? value.port : /^\d{1,5}$/.test(text) ? Number(text) : NaN
    if (!Number.isInteger(port) || port < 1 || port > 65535) return { error: 'invalidPort' }
  }

  const path = typeof value.path === 'string' ? value.path.trim() : ''
  if (path.length > 1024 || path.includes('\0')) return { error: 'invalidPath' }
  return { config: { path, host, port } }
}

/** Fills the defaults in. `env` is process.env (injected so that it can be tested). */
export function effectiveServer(config: AdbConfig, env: Record<string, string | undefined> = {}): AdbServer {
  const host = config.host || env.ANDROID_ADB_SERVER_ADDRESS?.trim() || DEFAULT_ADB_HOST
  const envPort = Number(env.ANDROID_ADB_SERVER_PORT)
  const port = config.port || (Number.isInteger(envPort) && envPort > 0 ? envPort : DEFAULT_ADB_SERVER_PORT)
  return { host, port, local: isLocalHost(host) }
}

/** The leading arguments of every adb command: only what the user set, the rest is left to adb's own defaults. */
export function adbServerArgs(config: AdbConfig): string[] {
  const args: string[] = []
  if (config.host) args.push('-H', config.host)
  if (config.port) args.push('-P', String(config.port))
  return args
}

/** `host:port` for display; IPv6 hosts are put in brackets. */
export function formatServerAddress(server: { host: string; port: number }): string {
  return `${server.host.includes(':') ? `[${server.host}]` : server.host}:${server.port}`
}

/** The settings form keeps the port as text, so that half-typed input is not lost; `parseAdbConfig` accepts it. */
export interface AdbForm {
  path: string
  host: string
  port: string
}

export const toAdbForm = (config: AdbConfig): AdbForm => ({
  path: config.path,
  host: config.host,
  port: config.port ? String(config.port) : ''
})
