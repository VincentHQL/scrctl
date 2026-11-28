import type { AppListPage, AppPageRequest, DeviceApp } from '../../shared/types'

/** Demo apps for `SCRCTL_MOCK=1`: enough of them to need several pages. */
const NAMES = [
  'Calendar',
  'Camera',
  'Chrome',
  'Clock',
  'Contacts',
  'Drive',
  'Files',
  'Gmail',
  'Maps',
  'Messages',
  'Music',
  'Notes',
  'Phone',
  'Photos',
  'Settings',
  'Weather'
]

function buildMockApps(): DeviceApp[] {
  const apps: DeviceApp[] = []
  for (let i = 0; i < 90; i++) {
    const name = NAMES[i % NAMES.length]
    const system = i % 3 === 0
    const round = Math.floor(i / NAMES.length)
    apps.push({
      packageName: `${system ? 'com.android' : 'com.demo'}.${name.toLowerCase()}${round ? round + 1 : ''}`,
      label: round ? `${name} ${round + 1}` : name,
      system
    })
  }
  return apps.sort((a, b) => a.label.localeCompare(b.label) || a.packageName.localeCompare(b.packageName))
}

const MOCK_APPS = buildMockApps()

/** The page `req` asks for, with the same search and system filtering the device does. */
export function mockAppPage(req: AppPageRequest): AppListPage {
  const query = req.query.trim().toLowerCase()
  const matches = MOCK_APPS.filter(
    (app) =>
      (req.includeSystem || !app.system) &&
      (!query || app.label.toLowerCase().includes(query) || app.packageName.toLowerCase().includes(query))
  )
  const offset = Math.min(req.offset, matches.length)
  return { total: matches.length, offset, apps: matches.slice(offset, offset + req.limit) }
}

/** A flat coloured square with the first letter, as a PNG-less stand-in (the UI only needs a data URL). */
export function mockIcon(app: DeviceApp): string {
  let hash = 0
  for (const ch of app.packageName) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96"><rect width="96" height="96" rx="22" fill="hsl(${hash % 360} 60% 50%)"/>` +
    `<text x="48" y="64" font-size="48" font-family="sans-serif" text-anchor="middle" fill="white">${app.label.charAt(0)}</text></svg>`
  return `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`
}
