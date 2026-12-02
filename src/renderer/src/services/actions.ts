import type { BatchAction, BatchResult } from '@shared/types'
import { t, tn } from '@/i18n'
import { useDevicesStore } from '@/stores/devices'
import { useGroupsStore } from '@/stores/groups'
import { useSelectionStore } from '@/stores/selection'
import { useUiStore } from '@/stores/ui'

/**
 * Runs an adb action on the given devices (the main process limits the concurrency) and reports
 * progress and the outcome in the status bar.
 */
export async function runBatchAction(
  action: BatchAction,
  serials: string[],
  options: { confirm?: boolean } = {}
): Promise<BatchResult | null> {
  const ui = useUiStore()
  const devices = useDevicesStore()
  const label = t(`batch.actions.${action}`)

  // reconnecting is meant for devices that are not healthy, only wireless devices can be disconnected,
  // everything else needs an online device
  const targets = serials.filter((serial) => {
    const device = devices.bySerial.get(serial)
    if (!device) return false
    if (action === 'disconnect') return device.connection === 'wifi'
    return action === 'reconnect' ? device.state !== 'online' : device.state === 'online'
  })
  if (!targets.length) {
    const reason = action === 'disconnect' ? t('batch.noWireless') : t('batch.noneAvailable')
    ui.notify(serials.length ? `${label}: ${reason}` : `${label}: ${t('batch.selectFirst')}`, 'error')
    return null
  }
  if (targets.some((s) => devices.bySerial.get(s)?.mock)) {
    ui.notify(`${label}: ${t('batch.mockUnsupported')}`, 'error')
    return null
  }

  if (options.confirm && !(await ui.confirm(tn('batch.confirm', targets.length, { action: label })))) return null

  let arg: string | undefined
  if (action === 'install') {
    const file = await window.scrctl.dialogs.pickFile({
      title: t('batch.pickApk'),
      filters: [{ name: t('batch.apkFilter'), extensions: ['apk'] }]
    })
    if (!file) return null
    arg = file
  } else if (action === 'upload') {
    const file = await window.scrctl.dialogs.pickFile({ title: t('batch.pickUpload') })
    if (!file) return null
    arg = file
  } else if (action === 'uninstall') {
    const pkg = await ui.ask({
      title: tn('batch.uninstallTitle', targets.length),
      placeholder: t('batch.packagePlaceholder'),
      confirmLabel: t('batch.actions.uninstall')
    })
    if (!pkg?.trim()) return null
    arg = pkg.trim()
  }

  const off = window.scrctl.devices.onBatchProgress((p) => {
    if (p.action === action) {
      const failed = p.failed ? tn('batch.progressFailed', p.failed) : ''
      ui.notify(`${label}: ${p.done}/${p.total}${failed}`)
    }
  })
  try {
    const result = await window.scrctl.devices.batch({ serials: targets, action, arg })
    if (result.failed.length) {
      ui.notify(
        `${label}: ${tn('batch.resultFailed', result.failed.length, {
          ok: result.succeeded.length,
          reason: result.failed[0].message
        })}`,
        'error'
      )
    } else {
      ui.notify(`${label}: ${tn('batch.resultDone', result.succeeded.length)}`, 'success')
    }
    return result
  } finally {
    off()
  }
}

/** Forgets a device and clears its group, selection, and task targets; false when it is connected again. */
function dropDevice(serial: string): boolean {
  if (!useDevicesStore().forget(serial)) return false
  useGroupsStore().assign([serial], null)
  const selection = useSelectionStore()
  if (selection.has(serial)) selection.toggle(serial)
  void window.scrctl.tasks.removeDevice(serial).catch(() => undefined)
  return true
}

/** Disconnects the offline devices among `serials` and drops them from the list. */
export async function removeOfflineDevices(serials: string[]): Promise<void> {
  const ui = useUiStore()
  const devices = useDevicesStore()
  if (!serials.length) {
    ui.notify(t('batch.removeNeedSelection'), 'error')
    return
  }
  const targets = serials
    .map((serial) => devices.bySerial.get(serial))
    .filter((d): d is NonNullable<typeof d> => !!d && d.state === 'offline' && !d.mock)
  if (!targets.length) {
    ui.notify(t('batch.removeOnlyOffline'), 'error')
    return
  }
  const skipped = serials.length - targets.length
  const note = skipped ? tn('batch.removeSkippedNote', skipped) : ''
  if (!(await ui.confirm(t('batch.removeTitle'), tn('batch.removeMessage', targets.length, { note })))) return

  const result = await window.scrctl.devices.batch({ serials: targets.map((d) => d.serial), action: 'disconnect' })
  const failed = new Set(result.failed.map((f) => f.serial))
  let removed = 0
  for (const device of targets) {
    if (!failed.has(device.serial) && dropDevice(device.serial)) removed++
  }
  if (removed < targets.length) {
    const first = result.failed[0]?.message
    ui.notify(
      tn('batch.removePartial', removed, {
        kept: targets.length - removed,
        reason: first ? ` (${first})` : ''
      }),
      'error'
    )
  } else {
    ui.notify(tn('batch.removeDone', removed, { skipped: skipped ? tn('batch.removeDoneSkipped', skipped) : '' }), 'success')
  }
}
