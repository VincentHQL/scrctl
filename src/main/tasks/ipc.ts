import { BrowserWindow, dialog, ipcMain } from 'electron'
import { writeFile } from 'node:fs/promises'
import { tr } from '../../shared/i18n.ts'
import { IPC } from '../../shared/ipc'
import type { TaskGroupInfo, TaskInput } from '../../shared/types'
import { getTaskConfig, setTaskConfig } from './config'
import type { TaskManager } from './manager'

function serialsOf(value: unknown): string[] | undefined {
  return Array.isArray(value) ? value.map(String) : undefined
}

/** Wires the task engine to the windows: commands in, snapshots and log lines out. */
export function registerTaskIpc(manager: TaskManager, broadcast: (channel: string, payload: unknown) => void): void {
  manager.on('changed', () => broadcast(IPC.tasksChanged, manager.snapshot()))
  manager.on('log', (event) => broadcast(IPC.tasksLog, event))

  ipcMain.handle(IPC.tasksSnapshot, () => manager.snapshot())
  ipcMain.handle(IPC.tasksConfigGet, () => getTaskConfig())
  ipcMain.handle(IPC.tasksConfigSet, (_e, raw: unknown) => {
    const result = setTaskConfig(raw)
    if (result.ok) manager.setMaxConcurrent(result.config.maxConcurrent)
    return result
  })
  ipcMain.handle(IPC.tasksLogs, (_e, taskId: string) => manager.logs(String(taskId)))
  ipcMain.handle(IPC.tasksSave, (_e, input: TaskInput) => manager.save(input))
  ipcMain.handle(IPC.tasksRemove, (_e, id: string) => manager.remove(String(id)))
  ipcMain.handle(IPC.tasksDuplicate, (_e, id: string) => manager.duplicate(String(id)))
  ipcMain.handle(IPC.tasksSetEnabled, (_e, id: string, enabled: boolean) =>
    manager.setScheduleEnabled(String(id), Boolean(enabled))
  )
  ipcMain.handle(IPC.tasksRun, (_e, id: string, serials?: string[]) =>
    manager.run(String(id), { serials: serialsOf(serials) })
  )
  ipcMain.handle(IPC.tasksStop, (_e, id: string, serials?: string[]) => manager.stop(String(id), serialsOf(serials)))
  ipcMain.handle(IPC.tasksStopAll, () => manager.stopAll())
  ipcMain.handle(IPC.tasksRetryFailed, (_e, id: string) => manager.retryFailed(String(id)))
  ipcMain.handle(IPC.tasksClearFinished, (_e, id: string) => manager.clearFinished(String(id)))
  ipcMain.handle(IPC.tasksSyncGroups, (_e, groups: Record<string, TaskGroupInfo>) => manager.syncGroups(groups))
  ipcMain.handle(IPC.tasksRenameDevice, (_e, from: string, to: string) => manager.renameDevice(String(from), String(to)))
  ipcMain.handle(IPC.tasksRemoveDevice, (_e, serial: string) => manager.removeDevice(String(serial)))
  ipcMain.handle(IPC.tasksExportLog, async (e, id: string, serial?: string) => {
    const win = BrowserWindow.fromWebContents(e.sender)
    const options = {
      title: tr('dialog.exportLog'),
      defaultPath: 'task-log.txt',
      filters: [{ name: tr('dialog.textFiles'), extensions: ['txt'] }]
    }
    const result = await (win ? dialog.showSaveDialog(win, options) : dialog.showSaveDialog(options))
    if (result.canceled || !result.filePath) return null
    await writeFile(result.filePath, manager.logText(String(id), serial ? String(serial) : undefined), 'utf8')
    return result.filePath
  })
}
