import { readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DEFAULT_COMPANION_PORT } from '../../shared/companion'

function userDataDir(): string {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { app } = require('electron') as typeof import('electron')
    if (app?.isReady?.() || app?.getPath) return app.getPath('userData')
  } catch {
    // unit tests run under plain Node without Electron
  }
  return join(tmpdir(), 'scrctl-companion')
}

export interface CompanionConfig {
  enabled: boolean
  port: number
  /** Optional override shown in QR; empty = auto-detect */
  hostOverride: string
}

const DEFAULT: CompanionConfig = {
  enabled: true,
  port: DEFAULT_COMPANION_PORT,
  hostOverride: ''
}

let current: CompanionConfig = { ...DEFAULT }

function filePath(): string {
  return join(userDataDir(), 'companion.json')
}

export function initCompanionConfig(): CompanionConfig {
  try {
    const raw = JSON.parse(readFileSync(filePath(), 'utf8')) as Partial<CompanionConfig>
    current = {
      enabled: raw.enabled !== false,
      port: Number(raw.port) > 0 && Number(raw.port) < 65536 ? Math.floor(Number(raw.port)) : DEFAULT.port,
      hostOverride: typeof raw.hostOverride === 'string' ? raw.hostOverride.trim() : ''
    }
  } catch {
    current = { ...DEFAULT }
  }
  return getCompanionConfig()
}

export function getCompanionConfig(): CompanionConfig {
  return { ...current }
}

export function setCompanionConfig(next: Partial<CompanionConfig>): CompanionConfig {
  current = {
    enabled: next.enabled ?? current.enabled,
    port:
      next.port !== undefined && Number(next.port) > 0 && Number(next.port) < 65536
        ? Math.floor(Number(next.port))
        : current.port,
    hostOverride:
      next.hostOverride !== undefined ? String(next.hostOverride).trim() : current.hostOverride
  }
  try {
    writeFileSync(filePath(), JSON.stringify(current, null, 2), 'utf8')
  } catch {
    // ignore persist errors
  }
  return getCompanionConfig()
}
