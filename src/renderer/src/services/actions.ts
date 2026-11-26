import type { BatchAction, BatchResult } from '@shared/types'
import { useDevicesStore } from '@/stores/devices'
import { useUiStore } from '@/stores/ui'

const LABELS: Record<BatchAction, string> = {
  reboot: '重启',
  shutdown: '关机',
  install: '安装',
  uninstall: '卸载',
  clean: '清理',
  upload: '上传',
  reconnect: '重连'
}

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
  const label = LABELS[action]

  // reconnecting is meant for devices that are not healthy; everything else needs an online device
  const targets = serials.filter((serial) => {
    const state = devices.bySerial.get(serial)?.state
    return action === 'reconnect' ? state !== 'online' : state === 'online'
  })
  if (!targets.length) {
    ui.notify(serials.length ? `${label}: 所选设备当前都不可用` : `${label}: 请先选择设备`, 'error')
    return null
  }
  if (targets.some((s) => devices.bySerial.get(s)?.mock)) {
    ui.notify(`${label}: 演示数据不支持该操作`, 'error')
    return null
  }

  if (options.confirm && !(await ui.confirm(`${label} ${targets.length} 台设备?`))) return null

  let arg: string | undefined
  if (action === 'install') {
    const file = await window.scrctl.dialogs.pickFile({
      title: '选择要安装的 APK',
      filters: [{ name: 'Android 安装包', extensions: ['apk'] }]
    })
    if (!file) return null
    arg = file
  } else if (action === 'upload') {
    const file = await window.scrctl.dialogs.pickFile({ title: '选择要上传的文件' })
    if (!file) return null
    arg = file
  } else if (action === 'uninstall') {
    const pkg = await ui.ask({
      title: `卸载应用 (${targets.length} 台设备)`,
      placeholder: '包名,例如 com.example.app',
      confirmLabel: '卸载'
    })
    if (!pkg?.trim()) return null
    arg = pkg.trim()
  }

  const off = window.scrctl.devices.onBatchProgress((p) => {
    if (p.action === action) ui.notify(`${label}: ${p.done}/${p.total}${p.failed ? `,失败 ${p.failed}` : ''}`)
  })
  try {
    const result = await window.scrctl.devices.batch({ serials: targets, action, arg })
    if (result.failed.length) {
      ui.notify(
        `${label}: 成功 ${result.succeeded.length},失败 ${result.failed.length} (${result.failed[0].message})`,
        'error'
      )
    } else {
      ui.notify(`${label}: ${result.succeeded.length} 台设备已完成`, 'success')
    }
    return result
  } finally {
    off()
  }
}
