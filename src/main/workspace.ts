import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { realpath, stat } from 'node:fs/promises'
import { dirname, isAbsolute, resolve } from 'node:path'
import { tr } from '../shared/i18n.ts'

/**
 * The script library workspace: the folder whose first-level sub folders (those holding a `project.json`)
 * are the script projects. The path is remembered in a small file, because the main process has to know
 * it before any window has loaded.
 */

/** The stored workspace path, or null when none was chosen yet (or the file is unreadable). */
export function readWorkspace(file: string): string | null {
  try {
    const path = (JSON.parse(readFileSync(file, 'utf8')) as { path?: unknown }).path
    return typeof path === 'string' && isAbsolute(path) ? path : null
  } catch {
    return null
  }
}

/** Checks that `path` is an existing folder and returns its real path. */
export async function validateWorkspace(path: unknown): Promise<string> {
  if (typeof path !== 'string' || !isAbsolute(path)) throw new Error(tr('script.notDirectory'))
  let real: string
  try {
    real = await realpath(resolve(path))
    if (!(await stat(real)).isDirectory()) throw new Error('not a directory')
  } catch {
    throw new Error(tr('script.notDirectory'))
  }
  return real
}

export function writeWorkspace(file: string, path: string): void {
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, JSON.stringify({ path }), 'utf8')
}
