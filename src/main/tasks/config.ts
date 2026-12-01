import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import {
  MAX_CONCURRENT_TASK_RUNS,
  TASK_CONCURRENCY_RANGE,
  type TaskConfig,
  type TaskConfigResult
} from '../../shared/types.ts'

// The task engine settings. They live in the main process, next to the task state, and are saved to a
// small JSON file so that they survive a restart.

let config: TaskConfig = { maxConcurrent: MAX_CONCURRENT_TASK_RUNS }
let configFile: string | null = null

/** A whole number within the range; text is accepted too, since a form may send it. */
export function parseMaxConcurrent(raw: unknown): number | null {
  const value = typeof raw === 'string' && raw.trim() !== '' ? Number(raw) : raw
  if (typeof value !== 'number' || !Number.isInteger(value)) return null
  if (value < TASK_CONCURRENCY_RANGE.min || value > TASK_CONCURRENCY_RANGE.max) return null
  return value
}

/** Loads the saved settings; a missing or damaged file means the defaults. */
export function initTaskConfig(file: string | null): void {
  configFile = file
  if (!file) return
  try {
    const data = JSON.parse(readFileSync(file, 'utf8')) as Partial<TaskConfig>
    const maxConcurrent = parseMaxConcurrent(data.maxConcurrent)
    if (maxConcurrent !== null) config = { maxConcurrent }
  } catch {
    // first run, or a damaged file
  }
}

export function getTaskConfig(): TaskConfig {
  return { ...config }
}

/** Validates, keeps and saves the settings. */
export function setTaskConfig(raw: unknown): TaskConfigResult {
  const maxConcurrent = parseMaxConcurrent((raw as Partial<TaskConfig> | null)?.maxConcurrent)
  if (maxConcurrent === null) return { ok: false, error: 'invalidConcurrency' }
  config = { maxConcurrent }
  if (configFile) {
    try {
      mkdirSync(dirname(configFile), { recursive: true })
      writeFileSync(configFile, JSON.stringify(config, null, 2), 'utf8')
    } catch {
      // not remembered: the setting still applies until the app quits
    }
  }
  return { ok: true, config: { ...config } }
}
