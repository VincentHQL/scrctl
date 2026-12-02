import './helpers/register.mjs'
import assert from 'node:assert/strict'
import { beforeEach, test } from 'node:test'
import type { BatchRequest, BatchResult, DeviceInfo } from '../src/shared/types.ts'

// The renderer reads `window` and `localStorage`; give it a minimal in-memory version of both.
const storage = new Map<string, string>()
const batchCalls: BatchRequest[] = []
const removedDevices: string[] = []
let batchImpl: (req: BatchRequest) => Promise<BatchResult> = async () => {
  throw new Error('batch not stubbed')
}
let emit: (infos: DeviceInfo[]) => void = () => {}

Object.assign(globalThis, {
  localStorage: {
    getItem: (k: string) => storage.get(k) ?? null,
    setItem: (k: string, v: string) => void storage.set(k, v)
  },
  window: {
    scrctl: {
      mock: false,
      devices: {
        list: async () => [],
        onChange: (cb: (infos: DeviceInfo[]) => void) => void (emit = cb),
        batch: async (req: BatchRequest) => {
          batchCalls.push(req)
          return batchImpl(req)
        }
      },
      tasks: {
        removeDevice: async (serial: string) => {
          removedDevices.push(serial)
        }
      }
    }
  }
})

const { createPinia, setActivePinia } = await import('pinia')
const { useDevicesStore } = await import('../src/renderer/src/stores/devices.ts')
const { useGroupsStore } = await import('../src/renderer/src/stores/groups.ts')
const { useSelectionStore } = await import('../src/renderer/src/stores/selection.ts')
const { useUiStore } = await import('../src/renderer/src/stores/ui.ts')
const { removeOfflineDevices } = await import('../src/renderer/src/services/actions.ts')

const USB = 'USB0001'
const WIFI = '192.168.1.8:5555'
const WIFI2 = '192.168.1.9:5555'
const ONLINE = 'ONLINE01'
const UNAUTH = 'UNAUTH01'

const info = (serial: string, state: DeviceInfo['state'], rawState = state === 'online' ? 'device' : state): DeviceInfo => ({
  serial,
  state,
  rawState,
  model: `Model_${serial}`,
  manufacturer: 'Acme',
  androidVersion: '13',
  sdk: 33,
  connection: serial.includes(':') ? 'wifi' : 'usb'
})

const tick = (): Promise<void> => new Promise((resolve) => setImmediate(resolve))
const ok = (req: BatchRequest): BatchResult => ({ action: req.action, total: req.serials.length, succeeded: req.serials, failed: [] })

/** Starts the stores with USB / WIFI / WIFI2 remembered but gone, ONLINE connected and UNAUTH unauthorized. */
async function setup() {
  setActivePinia(createPinia())
  const devices = useDevicesStore()
  await devices.init()
  emit([info(USB, 'online'), info(WIFI, 'online'), info(WIFI2, 'online'), info(ONLINE, 'online'), info(UNAUTH, 'abnormal', 'unauthorized')])
  emit([info(ONLINE, 'online'), info(UNAUTH, 'abnormal', 'unauthorized')])
  return { devices, groups: useGroupsStore(), selection: useSelectionStore(), ui: useUiStore() }
}

/** Runs removeOfflineDevices and answers its confirm dialog. */
async function remove(serials: string[], answer: string | null = '') {
  const ui = useUiStore()
  const done = removeOfflineDevices(serials)
  await tick()
  if (ui.prompt) ui.answer(answer)
  await done
}

beforeEach(() => {
  storage.clear()
  batchCalls.length = 0
  removedDevices.length = 0
  batchImpl = async (req) => ok(req)
})

test('offline devices show as offline once adb stops listing them', async () => {
  const { devices } = await setup()
  assert.equal(devices.bySerial.get(USB)?.state, 'offline')
  assert.equal(devices.bySerial.get(WIFI)?.state, 'offline')
  assert.equal(devices.bySerial.get(ONLINE)?.state, 'online')
  assert.equal(devices.bySerial.get(UNAUTH)?.state, 'abnormal')
})

test('with nothing selected it only complains', async () => {
  const { devices, ui } = await setup()
  await remove([])
  assert.equal(ui.message?.kind, 'error')
  assert.match(ui.message?.text ?? '', /请先选择/)
  assert.equal(ui.prompt, null)
  assert.equal(batchCalls.length, 0)
  assert.equal(devices.total, 5)
})

test('online and unauthorized devices cannot be deleted: no dialog, no adb call', async () => {
  const { devices, ui } = await setup()
  await remove([ONLINE, UNAUTH])
  assert.equal(ui.message?.kind, 'error')
  assert.match(ui.message?.text ?? '', /只能删除离线设备/)
  assert.equal(ui.prompt, null)
  assert.equal(batchCalls.length, 0)
  assert.equal(devices.total, 5)
})

test('unknown serials are ignored', async () => {
  const { ui } = await setup()
  await remove(['NOPE'])
  assert.equal(ui.message?.kind, 'error')
  assert.equal(batchCalls.length, 0)
})

test('a mixed selection deletes only the offline devices and cleans up after them', async () => {
  const { devices, groups, selection, ui } = await setup()
  const group = groups.add('lab')
  groups.assign([USB, WIFI, ONLINE], group)
  selection.set([USB, WIFI, WIFI2, ONLINE, UNAUTH])

  const done = removeOfflineDevices(selection.list)
  await tick()
  // the confirm names the right count and mentions the skipped ones
  assert.equal(ui.prompt?.title, '删除设备')
  assert.match(ui.prompt?.message ?? '', /断开 3 台离线设备/)
  assert.match(ui.prompt?.message ?? '', /另有 2 台非离线设备会被跳过/)
  assert.equal(batchCalls.length, 0, 'nothing happens before the user confirms')
  ui.answer('')
  await done

  assert.equal(batchCalls.length, 1)
  assert.equal(batchCalls[0].action, 'disconnect')
  assert.deepEqual([...batchCalls[0].serials].sort(), [USB, WIFI, WIFI2].sort())

  assert.deepEqual(devices.list.map((d) => d.serial).sort(), [ONLINE, UNAUTH].sort())
  assert.equal(groups.groupOf(USB), null)
  assert.equal(groups.groupOf(WIFI), null)
  assert.equal(groups.groupOf(ONLINE), group, 'a device that was not deleted keeps its group')
  assert.deepEqual([...selection.list].sort(), [ONLINE, UNAUTH].sort())
  assert.deepEqual([...removedDevices].sort(), [USB, WIFI, WIFI2].sort(), 'tasks drop the deleted devices')
  assert.equal(ui.message?.kind, 'success')
  assert.match(ui.message?.text ?? '', /已删除 3 台离线设备,跳过 2 台/)
})

test('deleting is remembered across restarts', async () => {
  await setup()
  await remove([USB])
  const saved = JSON.parse(storage.get('scrctl.knownDevices') ?? '{}')
  assert.equal(USB in saved, false)
  assert.ok(WIFI in saved)
})

test('cancelling the dialog changes nothing', async () => {
  const { devices, selection } = await setup()
  selection.set([USB, WIFI])
  await remove(selection.list, null)
  assert.equal(batchCalls.length, 0)
  assert.equal(devices.total, 5)
  assert.deepEqual([...selection.list].sort(), [USB, WIFI].sort())
})

test('a device whose disconnect failed stays in the list, the others are removed', async () => {
  const { devices, selection, ui } = await setup()
  batchImpl = async (req) => ({
    action: req.action,
    total: req.serials.length,
    succeeded: req.serials.filter((s) => s !== WIFI),
    failed: [{ serial: WIFI, message: 'error: boom' }]
  })
  selection.set([USB, WIFI])
  await remove(selection.list)
  assert.equal(devices.bySerial.has(USB), false)
  assert.equal(devices.bySerial.has(WIFI), true)
  assert.ok(selection.has(WIFI), 'the failed device stays selected')
  assert.deepEqual(removedDevices, [USB], 'only successfully dropped devices leave their tasks')
  assert.equal(ui.message?.kind, 'error')
  assert.match(ui.message?.text ?? '', /已删除 1 台,未删除 1 台 \(error: boom\)/)
})

test('a device that comes back online while deleting is not removed', async () => {
  const { devices, ui } = await setup()
  batchImpl = async (req) => {
    emit([info(ONLINE, 'online'), info(UNAUTH, 'abnormal', 'unauthorized'), info(WIFI, 'online')])
    return ok(req)
  }
  await remove([WIFI, USB])
  assert.equal(devices.bySerial.get(WIFI)?.state, 'online')
  assert.equal(devices.bySerial.has(USB), false)
  assert.equal(ui.message?.kind, 'error')
  assert.match(ui.message?.text ?? '', /已删除 1 台,未删除 1 台/)
})

test('a device adb still lists as "offline" can be deleted', async () => {
  const { devices } = await setup()
  emit([info(ONLINE, 'online'), info(UNAUTH, 'abnormal', 'unauthorized'), info(WIFI, 'offline')])
  await remove([WIFI])
  assert.equal(batchCalls.length, 1)
  assert.equal(devices.bySerial.has(WIFI), false)
})