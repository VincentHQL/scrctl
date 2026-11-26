import type { ConnectionType, DeviceState } from '@shared/types'

/** A device as shown in the UI: live adb data merged with what is remembered about it. */
export interface DeviceView {
  serial: string
  /** the "ID: 1001" label, stable across runs */
  number: number
  state: DeviceState
  rawState: string
  model: string
  androidVersion: string
  connection: ConnectionType
  /** the device never existed (mock data), so no stream is opened for it */
  mock?: boolean
}

export interface Group {
  id: string
  name: string
  parentId: string | null
}

export type GroupSelection = { kind: 'all' } | { kind: 'ungrouped' } | { kind: 'group'; id: string }

export type ViewMode = 'large' | 'compact' | 'list'
export type StatusFilter = 'all' | DeviceState
