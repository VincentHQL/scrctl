import { randomBytes } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tr } from '../../shared/i18n.ts'
import type { TaskLogLevel } from '../../shared/types'

/** one file of a library group, `src` is relative to the resources/jsrunner-native directory */
export interface NativeFile {
  name: string
  src: string
  size: number
  sha256: string
}

/** the files of one device directory (`<remoteBase>/<group>`); `digest` changes with any of the file contents */
export interface NativeGroup {
  digest: string
  files: NativeFile[]
}

/** what scripts/fetch-jsrunner-natives.mjs writes: per ABI, per group (`opencv`, `ocr`) */
export interface NativeManifest {
  schema: number
  opencvVersion: string
  abis: Record<string, Record<string, NativeGroup | undefined>>
}

export interface NativeAdb {
  run(args: string[], timeoutMs?: number): Promise<{ code: number; stdout: string; stderr: string }>
}

export interface NativeInstaller {
  /** makes sure the device has the OpenCV and OCR libraries of this app; throws NativeSyncError when it cannot */
  ensure(serial: string, signal: AbortSignal, log: (level: TaskLogLevel, text: string) => void): Promise<void>
}

export class NativeSyncError extends Error {}

const GROUP_NAMES: Record<string, string> = { opencv: 'OpenCV', ocr: 'OCR' }
const MARKER = '.native'
const SCHEMA = 1
const PUSH_TIMEOUT = 300_000

export function parseNativeManifest(text: string): NativeManifest | null {
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    return null
  }
  if (!value || typeof value !== 'object') return null
  const m = value as Partial<NativeManifest>
  if (m.schema !== SCHEMA || !m.abis || typeof m.abis !== 'object') return null
  return m as NativeManifest
}

/** the first ABI of the device's list (its own preference order) that the manifest has libraries for */
export function pickAbi(abiList: string, manifest: NativeManifest): string | null {
  for (const abi of abiList.split(/[,\s]+/).filter(Boolean)) {
    if (manifest.abis[abi] && Object.keys(manifest.abis[abi]).length > 0) return abi
  }
  return null
}

/** sh word for a plain file or directory name of ours (no quotes in it, checked by the manifest names) */
const word = (text: string): string => `'${text.replaceAll("'", `'\\''`)}'`

/** one shell command that prints, per group, `@group`, the marker line, then `name size` for each present file */
export function statusCommand(base: string, groups: Array<[string, NativeGroup]>): string {
  return groups
    .map(([group, info]) => {
      const dir = `${base}/${group}`
      const names = info.files.map((f) => word(f.name)).join(' ')
      return `echo @${group}; cat ${word(`${dir}/${MARKER}`)} 2>/dev/null; echo; cd ${word(dir)} 2>/dev/null && stat -c '%n %s' ${names} 2>/dev/null`
    })
    .join('; ')
}

/** the groups whose device directory is complete and carries the same digest */
export function currentGroups(output: string, groups: Array<[string, NativeGroup]>): Set<string> {
  const sections = new Map<string, string[]>()
  let current: string[] | null = null
  for (const raw of output.split('\n')) {
    const line = raw.replace(/\r$/, '')
    if (line.startsWith('@')) {
      current = []
      sections.set(line.slice(1), current)
    } else if (current) current.push(line)
  }
  const ok = new Set<string>()
  for (const [group, info] of groups) {
    const lines = sections.get(group) ?? []
    const sizes = new Map<string, number>()
    for (const line of lines.slice(1)) {
      const m = /^(.+) (\d+)$/.exec(line.trim())
      if (m) sizes.set(m[1], Number(m[2]))
    }
    if (lines[0]?.trim() === info.digest && info.files.every((f) => sizes.get(f.name) === f.size)) ok.add(group)
  }
  return ok
}

/** what `stat -c '%n %s'` and `sha256sum` print, checked against the manifest; returns the first problem */
export function verifyOutput(output: string, files: NativeFile[]): string | null {
  const sizes = new Map<string, number>()
  const hashes = new Map<string, string>()
  for (const raw of output.split('\n')) {
    const line = raw.trim()
    const hash = /^([0-9a-f]{64})\s+\*?(?:\.\/)?(.+)$/.exec(line)
    if (hash) hashes.set(hash[2], hash[1])
    else {
      const size = /^(.+) (\d+)$/.exec(line)
      if (size) sizes.set(size[1], Number(size[2]))
    }
  }
  for (const file of files) {
    if (sizes.get(file.name) !== file.size) return file.name
    // a device without sha256sum prints no hashes at all; the size is all there is to compare then
    if (hashes.size > 0 && hashes.get(file.name) !== file.sha256) return file.name
  }
  return null
}

export interface DeviceNativesOptions {
  adb: NativeAdb
  /** the resources/jsrunner-native directory */
  root: string
  remoteBase?: string
  newId?: () => string
}

/**
 * Installs the OpenCV and Rapid OCR libraries that the jsrunner engine loads from `<remoteBase>/opencv` and
 * `<remoteBase>/ocr`. They are not part of the engine jar: they are ABI specific and large, so they are bundled with the
 * app (resources/jsrunner-native) and pushed once; a later run only does a cheap check. A directory is replaced as a whole
 * and only after every file was verified, so an interrupted push never leaves a half installed library.
 */
export class DeviceNatives implements NativeInstaller {
  private readonly adb: NativeAdb
  private readonly root: string
  private readonly remoteBase: string
  private readonly newId: () => string
  private readonly abis = new Map<string, string>()
  private readonly queues = new Map<string, Promise<unknown>>()

  constructor(options: DeviceNativesOptions) {
    this.adb = options.adb
    this.root = options.root
    this.remoteBase = options.remoteBase ?? '/data/local/tmp/.scrctl'
    this.newId = options.newId ?? (() => randomBytes(4).toString('hex'))
  }

  /** one installation at a time per device: two runs starting together must not replace each other's directory */
  ensure(serial: string, signal: AbortSignal, log: (level: TaskLogLevel, text: string) => void): Promise<void> {
    const previous = this.queues.get(serial) ?? Promise.resolve()
    const next = previous.catch(() => undefined).then(() => this.install(serial, signal, log))
    this.queues.set(serial, next)
    const forget = (): void => {
      if (this.queues.get(serial) === next) this.queues.delete(serial)
    }
    next.then(forget, forget)
    return next
  }

  private async readManifest(): Promise<NativeManifest | null> {
    try {
      return parseNativeManifest(await readFile(join(this.root, 'manifest.json'), 'utf8'))
    } catch {
      return null
    }
  }

  private async sh(serial: string, command: string, timeoutMs = 20_000): Promise<{ code: number; stdout: string; stderr: string }> {
    return this.adb.run(['-s', serial, 'shell', command], timeoutMs)
  }

  private async abiOf(serial: string, manifest: NativeManifest, log: (level: TaskLogLevel, text: string) => void): Promise<string | null> {
    const known = this.abis.get(serial)
    if (known) return known
    let list = (await this.sh(serial, 'getprop ro.product.cpu.abilist')).stdout.trim()
    if (!list) list = (await this.sh(serial, 'getprop ro.product.cpu.abi')).stdout.trim()
    const abi = pickAbi(list, manifest)
    if (!abi) {
      log('w', tr('runner.nativeUnsupported', { abi: list || '?' }))
      return null
    }
    this.abis.set(serial, abi)
    return abi
  }

  private async install(serial: string, signal: AbortSignal, log: (level: TaskLogLevel, text: string) => void): Promise<void> {
    const manifest = await this.readManifest()
    // an app without bundled libraries (a dev checkout that never ran fetch:natives) still runs every other script
    if (!manifest) return
    const abi = await this.abiOf(serial, manifest, log)
    if (!abi) return
    if (signal.aborted) throw signal.reason

    const groups = Object.entries(manifest.abis[abi]).filter((entry): entry is [string, NativeGroup] => !!entry[1])
    const state = await this.sh(serial, `mkdir -p ${word(this.remoteBase)}; ${statusCommand(this.remoteBase, groups)}`)
    const current = state.code === 0 ? currentGroups(state.stdout, groups) : new Set<string>()
    for (const [group, info] of groups) {
      if (current.has(group)) continue
      if (signal.aborted) throw signal.reason
      await this.installGroup(serial, signal, abi, group, info, log)
    }
  }

  private async installGroup(
    serial: string,
    signal: AbortSignal,
    abi: string,
    group: string,
    info: NativeGroup,
    log: (level: TaskLogLevel, text: string) => void
  ): Promise<void> {
    const label = GROUP_NAMES[group] ?? group
    const megabytes = Math.max(1, Math.round(info.files.reduce((n, f) => n + f.size, 0) / 1048576))
    log('sys', tr('runner.nativeInstalling', { group: label, abi, size: megabytes }))
    const fail = (detail: string): NativeSyncError => new NativeSyncError(tr('runner.nativeFailed', { group: label, error: detail }))
    const tmp = `${this.remoteBase}/.native-${group}-${this.newId()}`
    const dir = `${this.remoteBase}/${group}`
    const run = async (args: string[], timeoutMs: number): Promise<string> => {
      if (signal.aborted) throw signal.reason
      const result = await this.adb.run(['-s', serial, ...args], timeoutMs)
      if (signal.aborted) throw signal.reason
      if (result.code !== 0) throw fail((result.stderr || result.stdout).trim() || String(result.code))
      return result.stdout
    }
    try {
      await run(['shell', `rm -rf ${word(tmp)}; mkdir -p ${word(tmp)}`], 15_000)
      for (const file of info.files) {
        await run(['push', join(this.root, ...file.src.split('/')), `${tmp}/${file.name}`], PUSH_TIMEOUT)
      }
      const names = info.files.map((f) => word(f.name)).join(' ')
      const checked = await run(
        ['shell', `cd ${word(tmp)} && stat -c '%n %s' ${names} && (sha256sum ${names} 2>/dev/null || true)`],
        120_000
      )
      const bad = verifyOutput(checked, info.files)
      if (bad) throw fail(tr('runner.nativeCorrupt', { file: bad }))
      // the marker goes in last and the directory is swapped in one step
      await run(
        ['shell', `cd ${word(tmp)} && chmod 755 . ${names} && echo ${word(info.digest)} > ${MARKER} && cd / && rm -rf ${word(dir)} && mv ${word(tmp)} ${word(dir)}`],
        30_000
      )
    } catch (error) {
      await this.adb.run(['-s', serial, 'shell', `rm -rf ${word(tmp)}`], 10_000).catch(() => undefined)
      throw error
    }
  }
}
