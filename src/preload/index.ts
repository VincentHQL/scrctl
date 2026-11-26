import { contextBridge, ipcRenderer, webFrame, type IpcRendererEvent } from 'electron'
import { IPC } from '../shared/ipc'
import type { ScrctlApi, Unsubscribe } from '../shared/api'

function subscribe<T>(channel: string, cb: (payload: T) => void): Unsubscribe {
  const listener = (_event: IpcRendererEvent, payload: T): void => cb(payload)
  ipcRenderer.on(channel, listener)
  return () => ipcRenderer.removeListener(channel, listener)
}

// Only narrow, purpose built functions are exposed; ipcRenderer itself never reaches the page.
const api: ScrctlApi = {
  platform: process.platform,
  versions: {
    electron: process.versions.electron,
    chrome: process.versions.chrome,
    node: process.versions.node
  },
  mock: process.env.SCRCTL_MOCK === '1',

  devices: {
    list: () => ipcRenderer.invoke(IPC.devicesList),
    onChange: (cb) => subscribe(IPC.devicesChanged, cb),
    connectWifi: (address) => ipcRenderer.invoke(IPC.devicesConnectWifi, address),
    pair: (address, code) => ipcRenderer.invoke(IPC.devicesPair, address, code),
    probe: (host, port) => ipcRenderer.invoke(IPC.devicesProbe, host, port),
    discover: () => ipcRenderer.invoke(IPC.devicesDiscover),
    adbStatus: () => ipcRenderer.invoke(IPC.devicesAdbStatus),
    batch: (req) => ipcRenderer.invoke(IPC.devicesBatch, req),
    onBatchProgress: (cb) => subscribe(IPC.devicesBatchProgress, cb)
  },

  stream: {
    start: (serial, profile) => ipcRenderer.invoke(IPC.streamStart, serial, profile),
    stop: (serial, profile) => ipcRenderer.invoke(IPC.streamStop, serial, profile),
    setVisible: (serial, profile, visible) =>
      ipcRenderer.invoke(IPC.streamVisible, serial, profile, visible),
    onPacket: (cb) => subscribe(IPC.streamPacket, cb),
    onEvent: (cb) => subscribe(IPC.streamEvent, cb)
  },

  control: {
    send: (targets, event, mirror) => ipcRenderer.invoke(IPC.controlSend, targets, event, mirror),
    setGroupSync: (enabled, serials) => ipcRenderer.invoke(IPC.controlGroupSync, enabled, serials)
  },

  system: {
    onStats: (cb) => subscribe(IPC.systemStats, cb)
  },

  scripts: {
    list: () => ipcRenderer.invoke(IPC.scriptsList),
    tree: (project) => ipcRenderer.invoke(IPC.scriptsTree, project),
    read: (project, file) => ipcRenderer.invoke(IPC.scriptsRead, project, file),
    write: (project, file, content) => ipcRenderer.invoke(IPC.scriptsWrite, project, file, content),
    createFile: (project, file) => ipcRenderer.invoke(IPC.scriptsCreateFile, project, file),
    createFolder: (project, folder) => ipcRenderer.invoke(IPC.scriptsCreateFolder, project, folder),
    createProject: (name) => ipcRenderer.invoke(IPC.scriptsCreateProject, name),
    rename: (project, from, to) => ipcRenderer.invoke(IPC.scriptsRename, project, from, to),
    remove: (project, target) => ipcRenderer.invoke(IPC.scriptsRemove, project, target),
    deleteProject: (name) => ipcRenderer.invoke(IPC.scriptsDeleteProject, name),
    renameProject: (from, to) => ipcRenderer.invoke(IPC.scriptsRenameProject, from, to),
    duplicateProject: (name) => ipcRenderer.invoke(IPC.scriptsDuplicateProject, name),
    importProject: () => ipcRenderer.invoke(IPC.scriptsImportProject),
    importFiles: (project) => ipcRenderer.invoke(IPC.scriptsImportFiles, project),
    exportProject: (name) => ipcRenderer.invoke(IPC.scriptsExportProject, name)
  },

  tasks: {
    snapshot: () => ipcRenderer.invoke(IPC.tasksSnapshot),
    onChange: (cb) => subscribe(IPC.tasksChanged, cb),
    onLog: (cb) => subscribe(IPC.tasksLog, cb),
    logs: (taskId) => ipcRenderer.invoke(IPC.tasksLogs, taskId),
    save: (input) => ipcRenderer.invoke(IPC.tasksSave, input),
    remove: (id) => ipcRenderer.invoke(IPC.tasksRemove, id),
    duplicate: (id) => ipcRenderer.invoke(IPC.tasksDuplicate, id),
    setScheduleEnabled: (id, enabled) => ipcRenderer.invoke(IPC.tasksSetEnabled, id, enabled),
    run: (id, serials) => ipcRenderer.invoke(IPC.tasksRun, id, serials),
    stop: (id, serials) => ipcRenderer.invoke(IPC.tasksStop, id, serials),
    stopAll: () => ipcRenderer.invoke(IPC.tasksStopAll),
    retryFailed: (id) => ipcRenderer.invoke(IPC.tasksRetryFailed, id),
    clearFinished: (id) => ipcRenderer.invoke(IPC.tasksClearFinished, id),
    syncGroups: (groups) => ipcRenderer.invoke(IPC.tasksSyncGroups, groups),
    exportLog: (id, serial) => ipcRenderer.invoke(IPC.tasksExportLog, id, serial)
  },

  windows: {
    openPopout: (serial) => ipcRenderer.invoke(IPC.windowPopout, serial),
    openPage: (page) => ipcRenderer.invoke(IPC.windowPage, page),
    setAspectRatio: (ratio, extraHeight) => ipcRenderer.invoke(IPC.windowAspect, ratio, extraHeight)
  },

  dialogs: {
    pickFile: (options) => ipcRenderer.invoke(IPC.dialogPickFile, options)
  },

  appearance: {
    setZoomFactor: (factor) => webFrame.setZoomFactor(factor)
  }
}

contextBridge.exposeInMainWorld('scrctl', api)
