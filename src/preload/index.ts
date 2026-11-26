import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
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
    deleteProject: (name) => ipcRenderer.invoke(IPC.scriptsDeleteProject, name)
  },

  windows: {
    openPopout: (serial) => ipcRenderer.invoke(IPC.windowPopout, serial),
    openPage: (page) => ipcRenderer.invoke(IPC.windowPage, page),
    setAspectRatio: (ratio, extraHeight) => ipcRenderer.invoke(IPC.windowAspect, ratio, extraHeight)
  },

  dialogs: {
    pickFile: (options) => ipcRenderer.invoke(IPC.dialogPickFile, options)
  }
}

contextBridge.exposeInMainWorld('scrctl', api)
