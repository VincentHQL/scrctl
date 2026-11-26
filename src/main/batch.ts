import { basename } from 'node:path'
import {
  MAX_CONCURRENT_ADB_JOBS,
  type BatchProgress,
  type BatchRequest,
  type BatchResult
} from '../shared/types'
import { runAdb, runAdbShell, type AdbResult } from './adb'
import { TaskQueue } from './queue'

const queue = new TaskQueue(MAX_CONCURRENT_ADB_JOBS)

function safeShellArg(value: string): boolean {
  return /^[\w.\-]+$/.test(value)
}

function execute(serial: string, req: BatchRequest): Promise<AdbResult> {
  switch (req.action) {
    case 'reboot':
      return runAdb(['-s', serial, 'reboot'], 30_000)
    case 'shutdown':
      return runAdbShell(serial, 'reboot -p', 30_000)
    case 'reconnect':
      return serial.includes(':')
        ? runAdb(['connect', serial], 15_000)
        : runAdb(['-s', serial, 'reconnect'], 15_000)
    case 'clean':
      return runAdbShell(serial, 'pm trim-caches 128G; am kill-all', 60_000)
    case 'install':
      if (!req.arg) return Promise.resolve({ code: 1, stdout: '', stderr: 'no apk selected' })
      return runAdb(['-s', serial, 'install', '-r', req.arg], 5 * 60_000).then((r) =>
        r.code === 0 && !/Success/.test(r.stdout) ? { ...r, code: 1, stderr: r.stdout || r.stderr } : r
      )
    case 'uninstall':
      if (!req.arg || !safeShellArg(req.arg)) {
        return Promise.resolve({ code: 1, stdout: '', stderr: 'invalid package name' })
      }
      return runAdb(['-s', serial, 'uninstall', req.arg], 60_000).then((r) =>
        r.code === 0 && !/Success/.test(r.stdout) ? { ...r, code: 1, stderr: r.stdout || r.stderr } : r
      )
    case 'upload':
      if (!req.arg) return Promise.resolve({ code: 1, stdout: '', stderr: 'no file selected' })
      return runAdb(['-s', serial, 'push', req.arg, `/sdcard/Download/${basename(req.arg)}`], 10 * 60_000)
  }
}

/** Runs one adb action on many devices, at most MAX_CONCURRENT_ADB_JOBS at a time. */
export async function runBatch(
  req: BatchRequest,
  onProgress: (progress: BatchProgress) => void
): Promise<BatchResult> {
  const serials = [...new Set(req.serials)]
  const result: BatchResult = { action: req.action, total: serials.length, succeeded: [], failed: [] }
  let done = 0
  onProgress({ action: req.action, total: serials.length, done, failed: 0 })

  await Promise.all(
    serials.map((serial) =>
      queue.add(async () => {
        const r = await execute(serial, req)
        if (r.code === 0) {
          result.succeeded.push(serial)
        } else {
          result.failed.push({ serial, message: (r.stderr || r.stdout).trim().split('\n').pop() ?? 'failed' })
        }
        done++
        onProgress({ action: req.action, total: serials.length, done, failed: result.failed.length })
      })
    )
  )
  return result
}
