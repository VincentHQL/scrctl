import { tr } from './i18n.ts'

export const DEFAULT_ADB_PORT = 5555
const MAX_TARGETS = 256

export function isIPv4(value: string): boolean {
  const parts = value.split('.')
  return (
    parts.length === 4 && parts.every((p) => /^\d{1,3}$/.test(p) && Number(p) >= 0 && Number(p) <= 255)
  )
}

export function isPort(value: string | number): boolean {
  const text = String(value).trim()
  return /^\d{1,5}$/.test(text) && Number(text) >= 1 && Number(text) <= 65535
}

export function splitAddress(value: string): { host: string; port: number } | null {
  const [host, port, ...rest] = value.trim().split(':')
  if (rest.length || !isIPv4(host)) return null
  if (port === undefined) return { host, port: DEFAULT_ADB_PORT }
  return isPort(port) ? { host, port: Number(port) } : null
}

export interface ParsedTargets {
  /** unique `host:port` addresses */
  targets: string[]
  /** entries that could not be understood */
  invalid: string[]
}

/**
 * Parses a pasted list of devices. Entries are separated by new lines, spaces, commas or semicolons and
 * can be `ip`, `ip:port` or a last-octet range `192.168.1.100-120[:port]`. A missing port means 5555.
 */
export function parseTargets(text: string): ParsedTargets {
  const targets = new Set<string>()
  const invalid: string[] = []
  for (const entry of text.split(/[\s,;]+/).filter(Boolean)) {
    const range = /^(\d{1,3}\.\d{1,3}\.\d{1,3}\.)(\d{1,3})-(\d{1,3})(?::(\d{1,5}))?$/.exec(entry)
    if (range) {
      const [, prefix, from, to, port = String(DEFAULT_ADB_PORT)] = range
      const start = Number(from)
      const end = Number(to)
      if (start > end || end > 255 || !isIPv4(`${prefix}${start}`) || !isPort(port)) {
        invalid.push(entry)
        continue
      }
      for (let i = start; i <= end; i++) targets.add(`${prefix}${i}:${port}`)
      continue
    }
    const parsed = splitAddress(entry)
    if (parsed) targets.add(`${parsed.host}:${parsed.port}`)
    else invalid.push(entry)
  }
  const list = [...targets]
  if (list.length > MAX_TARGETS) {
    return { targets: list.slice(0, MAX_TARGETS), invalid: [...invalid, tr('address.overLimit', { max: MAX_TARGETS, n: list.length - MAX_TARGETS })] }
  }
  return { targets: list, invalid }
}
