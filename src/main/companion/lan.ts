import os from 'node:os'

/** Prefer a private IPv4 suitable for LAN QR invites. */
export function detectLanIPv4(): string | null {
  const nets = os.networkInterfaces()
  const candidates: string[] = []
  for (const entries of Object.values(nets)) {
    if (!entries) continue
    for (const entry of entries) {
      if (entry.family !== 'IPv4' || entry.internal) continue
      candidates.push(entry.address)
    }
  }
  const preferred =
    candidates.find((ip) => ip.startsWith('192.168.')) ||
    candidates.find((ip) => ip.startsWith('10.')) ||
    candidates.find((ip) => {
      const m = /^172\.(\d+)\./.exec(ip)
      if (!m) return false
      const n = Number(m[1])
      return n >= 16 && n <= 31
    })
  return preferred ?? candidates[0] ?? null
}
