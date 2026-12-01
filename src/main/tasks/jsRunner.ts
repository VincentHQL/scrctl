import type { ChildProcess } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdtemp, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve, sep } from 'node:path'
import { StringDecoder } from 'node:string_decoder'
import { tr } from '../../shared/i18n.ts'
import type { TaskLogLevel, TaskRunnerInfo } from '../../shared/types'
import { NativeSyncError, type NativeInstaller } from './nativeLibs.ts'
import type { TaskRunContext, TaskRunner, TaskRunOutcome } from './runner.ts'

/** The adb calls the runner makes; `runAdb` and `spawnAdb` of adb.ts satisfy it, tests bring their own. */
export interface JsRunnerAdb {
  run(args: string[], timeoutMs?: number): Promise<{ code: number; stdout: string; stderr: string }>
  spawn(args: string[]): ChildProcess
}

export interface JsRunnerOptions {
  adb: JsRunnerAdb
  /** the dex jar of the script engine (`resources/jsrunner`) */
  jarFile: string
  /** the script library directory; null while no workspace is chosen */
  scriptsRoot: () => string | null
  /** where on the device a run puts its files, one sub directory per run */
  remoteBase?: string
  fileExists?: (path: string) => boolean
  /** puts the OpenCV and OCR libraries on the device before a run; without it nothing is installed */
  natives?: NativeInstaller
  /** a fresh id per run, so each run has its own device folder (tests pin it) */
  newRunId?: () => string
}

/** What the engine prints on stdout, one JSON object per line (see Out.kt of the jsrunner). */
export type RunnerEvent =
  | { kind: 'log'; level: TaskLogLevel; text: string }
  | { kind: 'error'; message: string; file?: string; line?: number; stack?: string }
  | { kind: 'exit'; code: number }
  /** anything that is not the protocol, e.g. what app_process itself prints */
  | { kind: 'raw'; text: string }

/** The engine exits with 2 when the project could not be started (bad project.json, missing entry...). */
export const EXIT_CONFIG = 2
/** The engine exits with 3 when another engine already runs on the device (its lock is taken). */
export const EXIT_BUSY = 3

const LEVELS: Record<string, TaskLogLevel> = { e: 'e', error: 'e', w: 'w', warn: 'w', warning: 'w' }

export function parseRunnerLine(line: string): RunnerEvent | null {
  const text = line.replace(/\r$/, '')
  if (text.trim() === '') return null
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    return { kind: 'raw', text }
  }
  if (!value || typeof value !== 'object') return { kind: 'raw', text }
  const o = value as Record<string, unknown>
  if (o.t === 'log') {
    return { kind: 'log', level: LEVELS[String(o.lv)] ?? 'i', text: typeof o.msg === 'string' ? o.msg : String(o.msg ?? '') }
  }
  if (o.t === 'error') {
    return {
      kind: 'error',
      message: typeof o.msg === 'string' ? o.msg : String(o.msg ?? ''),
      file: typeof o.file === 'string' ? o.file : undefined,
      line: typeof o.line === 'number' ? o.line : undefined,
      stack: typeof o.stack === 'string' && o.stack ? o.stack : undefined
    }
  }
  if (o.t === 'exit' && typeof o.code === 'number') return { kind: 'exit', code: o.code }
  return { kind: 'raw', text }
}

/** Cuts a byte stream into lines; a UTF-8 character or a line may arrive in two chunks. */
export class LineBuffer {
  private readonly decoder = new StringDecoder('utf8')
  private rest = ''

  push(chunk: Buffer | string): string[] {
    this.rest += typeof chunk === 'string' ? chunk : this.decoder.write(chunk)
    const lines = this.rest.split('\n')
    this.rest = lines.pop() ?? ''
    return lines
  }

  /** What is left when the stream ends. */
  flush(): string[] {
    const last = this.rest + this.decoder.end()
    this.rest = ''
    return last ? [last] : []
  }
}

/** Single quotes for the device's shell; the text becomes one word. */
export function shellQuote(text: string): string {
  return `'${text.replaceAll("'", `'\\''`)}'`
}

/** The text shown for a script error: the message with where it happened. */
export function errorSummary(error: { message: string; file?: string; line?: number }): string {
  const where = error.file ? `${error.file}${error.line ? `:${error.line}` : ''}` : ''
  return where ? `${error.message} (${where})` : error.message
}

/** What a finished process means for the task run. */
export function outcomeOf(result: {
  exitCode: number | null
  error: { message: string; file?: string; line?: number } | null
  tail: string
}): TaskRunOutcome {
  const { exitCode, error } = result
  if (exitCode === EXIT_BUSY) return { ok: false, result: tr('runner.deviceBusy') }
  if (exitCode === 0) return { ok: true, result: tr('runner.finished') }
  if (exitCode === EXIT_CONFIG) return { ok: false, result: tr('runner.configError', { error: error ? errorSummary(error) : tr('runner.noDetail') }) }
  if (exitCode !== null) {
    return { ok: false, result: error ? tr('runner.scriptFailed', { error: errorSummary(error) }) : tr('runner.exitCode', { code: exitCode }) }
  }
  // no exit line: the process was killed or adb lost the device
  const detail = result.tail.trim()
  return { ok: false, result: detail ? tr('runner.noExit', { detail }) : tr('runner.noExitPlain') }
}

class StepFailed extends Error {}

/**
 * Runs a task on a device with the jsrunner script engine: pushes the engine, the project and the
 * task arguments, starts it with `app_process` and turns its stdout into task logs. The engine itself
 * reads project.json and the arguments, and arms a device-side watcher that deletes the pushed files
 * when the engine process dies. This class moves files, watches the process, and removes the same
 * directory again in case that watcher never started. Every run gets its own device folder, so a
 * refused start never removes the files of an engine that is still running. The engine takes the
 * device lock itself and exits with EXIT_BUSY when another engine holds it.
 */
export class JsRunner implements TaskRunner {
  private readonly adb: JsRunnerAdb
  private readonly jarFile: string
  private readonly scriptsRoot: () => string | null
  private readonly remoteBase: string
  private readonly fileExists: (path: string) => boolean
  private readonly natives: NativeInstaller | null
  private readonly newRunId: () => string

  constructor(options: JsRunnerOptions) {
    this.adb = options.adb
    this.jarFile = options.jarFile
    this.scriptsRoot = options.scriptsRoot
    this.remoteBase = options.remoteBase ?? '/data/local/tmp/.scrctl'
    this.fileExists = options.fileExists ?? existsSync
    this.natives = options.natives ?? null
    this.newRunId = options.newRunId ?? (() => randomBytes(4).toString('hex'))
  }

  /** read when asked: the engine file is checked every time, so a rebuilt app picks it up */
  get info(): TaskRunnerInfo {
    if (!this.fileExists(this.jarFile)) return { available: false, simulated: false, message: tr('runner.jarMissing') }
    return { available: true, simulated: false, message: '' }
  }

  /** runs that have not finished yet; a stopped run is still busy until its engine and folder are gone */
  private readonly active = new Set<Promise<TaskRunOutcome>>()

  run(ctx: TaskRunContext): Promise<TaskRunOutcome> {
    const started = this.runOnce(ctx)
    this.active.add(started)
    const forget = (): void => void this.active.delete(started)
    started.then(forget, forget)
    return started
  }

  /** Waits for the stopped runs to finish their cleanup on the devices. */
  async settle(): Promise<void> {
    await Promise.allSettled([...this.active])
  }

  private async runOnce(ctx: TaskRunContext): Promise<TaskRunOutcome> {
    const { signal, serial, task } = ctx
    const projectDir = await this.localProject(task.project)
    const remote = `${this.remoteBase}/${task.id.replace(/[^A-Za-z0-9_-]/g, '_')}-${this.newRunId()}`
    if (signal.aborted) throw signal.reason
    const local = await mkdtemp(join(tmpdir(), 'scrctl-run-'))
    try {
      ctx.log('sys', tr('runner.pushing'))
      await this.natives?.ensure(serial, signal, (level, text) => ctx.log(level, text))
      const argsFile = join(local, 'args.json')
      await writeFile(argsFile, JSON.stringify(ctx.args), 'utf8')

      const step = async (name: string, args: string[], timeoutMs = 60_000): Promise<void> => {
        if (signal.aborted) throw signal.reason
        const result = await this.adb.run(['-s', serial, ...args], timeoutMs)
        if (signal.aborted) throw signal.reason
        if (result.code !== 0) {
          const detail = (result.stderr || result.stdout).trim() || String(result.code)
          throw new StepFailed(tr('runner.pushFailed', { step: name, error: detail }))
        }
      }
      await step(tr('runner.stepPrepare'), ['shell', `rm -rf ${remote} && mkdir -p ${remote}/project`], 15_000)
      await step(tr('runner.stepEngine'), ['push', this.jarFile, `${remote}/js.jar`])
      await step(tr('runner.stepProject'), ['push', `${projectDir}/.`, `${remote}/project`])
      await step(tr('runner.stepArguments'), ['push', argsFile, `${remote}/args.json`])

      return await this.execute(ctx, remote)
    } catch (error) {
      if (error instanceof StepFailed || error instanceof NativeSyncError) return { ok: false, result: error.message }
      throw error
    } finally {
      // the engine's own watcher covers a dead host; this covers a watcher that never started
      await this.adb.run(['-s', serial, 'shell', `rm -rf ${remote}`], 10_000).catch(() => undefined)
      await rm(local, { recursive: true, force: true }).catch(() => undefined)
    }
  }

  private async localProject(project: string): Promise<string> {
    const root = this.scriptsRoot()
    if (!root) throw new Error(tr('script.noWorkspace'))
    const dir = resolve(root, project)
    const info = dir.startsWith(resolve(root) + sep) ? await stat(dir).catch(() => null) : null
    if (!info?.isDirectory()) throw new Error(tr('runner.projectMissing', { project }))
    return dir
  }

  private execute(ctx: TaskRunContext, remote: string): Promise<TaskRunOutcome> {
    const { signal, serial, task } = ctx
    const command =
      `echo $$ > ${remote}/pid; ` +
      `CLASSPATH=${remote}/js.jar exec app_process / com.scrctl.jsrunner.Main ${remote}/project ` +
      `${shellQuote(`--entry=${task.entry}`)} --args=${remote}/args.json`

    ctx.log('sys', tr('runner.starting', { path: `${task.project}/${task.entry}` }))
    const child = this.adb.spawn(['-s', serial, 'shell', command])
    ctx.running()

    return new Promise<TaskRunOutcome>((resolveRun, rejectRun) => {
      let exitCode: number | null = null
      let error: { message: string; file?: string; line?: number } | null = null
      let tail = ''
      const stdout = new LineBuffer()
      const stderr = new LineBuffer()

      const handle = (line: string): void => {
        const event = parseRunnerLine(line)
        if (!event) return
        if (event.kind === 'log') ctx.log(event.level, event.text)
        else if (event.kind === 'exit') exitCode = event.code
        else if (event.kind === 'error') {
          error = event
          ctx.log('e', errorSummary(event))
          if (event.stack) ctx.log('e', event.stack)
        } else {
          tail = `${tail}\n${event.text}`.slice(-1000)
          ctx.log('w', event.text)
        }
      }

      const onAbort = (): void => {
        // killing the local adb does not always end the process on the device, so ask it to stop too
        void this.adb
          .run(['-s', serial, 'shell', `kill $(cat ${remote}/pid)`], 5000)
          .catch(() => undefined)
          .finally(() => child.kill())
      }
      signal.addEventListener('abort', onAbort, { once: true })
      const done = (): void => signal.removeEventListener('abort', onAbort)

      child.stdout?.on('data', (chunk: Buffer) => stdout.push(chunk).forEach(handle))
      child.stderr?.on('data', (chunk: Buffer) => stderr.push(chunk).forEach(handle))
      child.on('error', (spawnError) => {
        done()
        rejectRun(spawnError)
      })
      child.on('close', () => {
        done()
        stdout.flush().forEach(handle)
        stderr.flush().forEach(handle)
        if (signal.aborted) return rejectRun(signal.reason)
        resolveRun(outcomeOf({ exitCode, error, tail }))
      })
      if (signal.aborted) onAbort()
    })
  }
}
