import { t } from '@/i18n'
import type { DeviceView, Group } from '@/types'

/** Demo data used when the app is started with SCRCTL_MOCK=1 (UI work without devices). */

const MODELS: [string, string, DeviceView['connection']][] = [
  ['Xiaomi 13 Ultra', '13', 'wifi'],
  ['OPPO Find X6 Pro', '13', 'usb'],
  ['Google Pixel 7', '14', 'wifi'],
  ['Samsung Galaxy S23', '13', 'usb'],
  ['HUAWEI Mate 50', '12', 'usb'],
  ['vivo X90 Pro', '13', 'wifi'],
  ['OnePlus 11', '12', 'usb'],
  ['Redmi K60', '12', 'wifi']
]

export function mockDevices(count = 26): DeviceView[] {
  return Array.from({ length: count }, (_, i): DeviceView => {
    const [model, androidVersion, connection] = MODELS[i % MODELS.length]
    const state = i === 2 ? 'abnormal' : i % 11 === 10 ? 'offline' : 'online'
    return {
      serial: `mock-${1001 + i}`,
      number: 1001 + i,
      state,
      rawState: state === 'online' ? 'device' : state === 'abnormal' ? 'unauthorized' : 'offline',
      model,
      androidVersion,
      connection,
      mock: true
    }
  })
}

/** The demo groups, named in the language that is active when they are created. */
export function mockGroups(): Group[] {
  return [
    { id: 'g-douyin', name: t('mock.groupWarmup'), parentId: null },
    { id: 'g-dm', name: t('mock.groupDm'), parentId: null },
    { id: 'g-new', name: t('mock.groupNew'), parentId: null },
    { id: 'g-ios', name: t('mock.groupIos'), parentId: 'g-new' },
    { id: 'g-android', name: t('mock.groupAndroid'), parentId: 'g-new' }
  ]
}

export function mockAssignments(devices: DeviceView[]): Record<string, string> {
  const groups = ['g-douyin', 'g-dm', 'g-ios', 'g-android']
  const result: Record<string, string> = {}
  devices.forEach((d, i) => {
    if (i % 5 !== 4) result[d.serial] = groups[i % groups.length]
  })
  return result
}
