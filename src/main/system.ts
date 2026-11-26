import { execFile } from 'node:child_process'
import os from 'node:os'
import type { SystemStats } from '../shared/types'

function cpuTimes(): { idle: number; total: number } {
  let idle = 0
  let total = 0
  for (const cpu of os.cpus()) {
    idle += cpu.times.idle
    total += cpu.times.user + cpu.times.nice + cpu.times.sys + cpu.times.idle + cpu.times.irq
  }
  return { idle, total }
}

/**
 * os.freemem() on macOS only counts never-used pages, so the machine looks 99% full all the time.
 * "Used" as shown by Activity Monitor is active + wired + compressed pages, read from vm_stat.
 */
function macMemoryUsed(): Promise<number | null> {
  return new Promise((resolve) => {
    execFile('vm_stat', { timeout: 2000 }, (error, stdout) => {
      if (error) return resolve(null)
      const pageSize = Number(/page size of (\d+) bytes/.exec(stdout)?.[1] ?? 16384)
      const pages = (label: string): number =>
        Number(new RegExp(`${label}:\\s+(\\d+)`).exec(stdout)?.[1] ?? 0)
      const used = pages('Pages active') + pages('Pages wired down') + pages('Pages occupied by compressor')
      resolve(used * pageSize)
    })
  })
}

/** Samples host load every `intervalMs` and hands the result to `emit`. */
export function startStatsSampler(
  intervalMs: number,
  takeTraffic: () => { down: number; up: number },
  emit: (stats: SystemStats) => void
): () => void {
  let last = cpuTimes()
  let macUsed: number | null = null
  const timer = setInterval(() => {
    const now = cpuTimes()
    const totalDelta = now.total - last.total
    const idleDelta = now.idle - last.idle
    last = now
    const cpu = totalDelta > 0 ? Math.round((1 - idleDelta / totalDelta) * 100) : 0
    const memTotal = os.totalmem()
    const traffic = takeTraffic()
    const seconds = intervalMs / 1000
    if (process.platform === 'darwin') void macMemoryUsed().then((used) => (macUsed = used))
    emit({
      cpu,
      memTotal,
      memUsed: macUsed ?? memTotal - os.freemem(),
      netDown: traffic.down / seconds,
      netUp: traffic.up / seconds
    })
  }, intervalMs)
  return () => clearInterval(timer)
}
