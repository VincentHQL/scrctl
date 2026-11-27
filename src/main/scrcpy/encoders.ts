import { tr } from '../../shared/i18n.ts'
import { parseVideoEncoders, type EncoderReport } from '../../shared/encoders'
import { runAdb } from '../adb'
import { SERVER_VERSION, serverFile } from './binary'

const REMOTE_JAR = '/data/local/tmp/scrctl-encoders.jar'
const CACHE_MS = 60_000
const QUERY_LIMIT = 4

const cache = new Map<string, { at: number; report: EncoderReport }>()
const inflight = new Map<string, Promise<EncoderReport>>()

/**
 * Asks one device which video encoders it has, the way `scrcpy --list-encoders` does:
 * push the server and run it with `list_encoders=true`. The server lists MediaCodec
 * encoders and exits without opening a mirror session. The jar removes itself on exit.
 */
function queryDevice(serial: string, model: string): Promise<EncoderReport> {
  const running = inflight.get(serial)
  if (running) return running
  const job = queryDeviceNow(serial, model).finally(() => inflight.delete(serial))
  inflight.set(serial, job)
  return job
}

async function queryDeviceNow(serial: string, model: string): Promise<EncoderReport> {
  const push = await runAdb(['-s', serial, 'push', serverFile(), REMOTE_JAR], 60_000)
  if (push.code !== 0) {
    return { serial, model, encoders: [], error: push.stderr.trim() || tr('encoder.pushFailed') }
  }
  const run = await runAdb(
    [
      '-s',
      serial,
      'shell',
      `CLASSPATH=${REMOTE_JAR}`,
      'app_process',
      '/',
      'com.genymobile.scrcpy.Server',
      SERVER_VERSION,
      'list_encoders=true'
    ],
    20_000
  )
  const encoders = parseVideoEncoders(`${run.stdout}\n${run.stderr}`)
  if (!encoders.length) {
    const detail = (run.stderr || run.stdout).trim().split('\n').pop() ?? ''
    return { serial, model, encoders: [], error: detail.slice(0, 200) || tr('encoder.noList') }
  }
  return { serial, model, encoders, error: '' }
}

async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length)
  let next = 0
  const worker = async (): Promise<void> => {
    for (;;) {
      const index = next++
      if (index >= items.length) return
      out[index] = await fn(items[index])
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker))
  return out
}

/** Encoder lists of the online devices. Recent answers are reused unless `force` is set. */
export function listDeviceEncoders(
  devices: { serial: string; model: string }[],
  force = false
): Promise<EncoderReport[]> {
  return mapLimit(devices, QUERY_LIMIT, (device) => {
    const hit = cache.get(device.serial)
    if (!force && hit && Date.now() - hit.at < CACHE_MS) return Promise.resolve(hit.report)
    return queryDevice(device.serial, device.model).then((report) => {
      if (!report.error) cache.set(device.serial, { at: Date.now(), report })
      return report
    })
  })
}
