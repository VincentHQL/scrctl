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

  app: {
    getVersion: () => ipcRenderer.invoke(IPC.appGetVersion)
  },

  update: {
    getStatus: () => ipcRenderer.invoke(IPC.updateStatus),
    check: (silent) => ipcRenderer.invoke(IPC.updateCheck, Boolean(silent)),
    download: () => ipcRenderer.invoke(IPC.updateDownload),
    openDownload: () => ipcRenderer.invoke(IPC.updateOpenDownload),
    onChange: (cb) => subscribe(IPC.updateChanged, cb)
  },

  devices: {
    list: () => ipcRenderer.invoke(IPC.devicesList),
    onChange: (cb) => subscribe(IPC.devicesChanged, cb),
    connectWifi: (address) => ipcRenderer.invoke(IPC.devicesConnectWifi, address),
    pair: (address, code) => ipcRenderer.invoke(IPC.devicesPair, address, code),
    probe: (host, port) => ipcRenderer.invoke(IPC.devicesProbe, host, port),
    discover: () => ipcRenderer.invoke(IPC.devicesDiscover),
    adbStatus: () => ipcRenderer.invoke(IPC.devicesAdbStatus),
    listEncoders: (serials, force) => ipcRenderer.invoke(IPC.devicesListEncoders, serials, Boolean(force)),
    listApps: (serial, request) => ipcRenderer.invoke(IPC.devicesListApps, serial, request),
    onAppIcon: (cb) => subscribe(IPC.devicesAppIcon, cb),
    batch: (req) => ipcRenderer.invoke(IPC.devicesBatch, req),
    onBatchProgress: (cb) => subscribe(IPC.devicesBatchProgress, cb),
    screenshot: (serial) => ipcRenderer.invoke(IPC.devicesScreenshot, serial)
  },

  stream: {
    start: (serial, profile, options) => ipcRenderer.invoke(IPC.streamStart, serial, profile, options),
    stop: (serial, profile) => ipcRenderer.invoke(IPC.streamStop, serial, profile),
    setVisible: (serial, profile, visible) =>
      ipcRenderer.invoke(IPC.streamVisible, serial, profile, visible),
    requestKeyFrame: (serial, profile) => ipcRenderer.invoke(IPC.streamKeyFrame, serial, profile),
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
    workspace: () => ipcRenderer.invoke(IPC.scriptsWorkspace),
    pickWorkspace: () => ipcRenderer.invoke(IPC.scriptsPickWorkspace),
    setWorkspace: (path) => ipcRenderer.invoke(IPC.scriptsSetWorkspace, path),
    onWorkspaceChange: (cb) => subscribe(IPC.scriptsWorkspaceChanged, cb),
    list: () => ipcRenderer.invoke(IPC.scriptsList),
    tree: (project) => ipcRenderer.invoke(IPC.scriptsTree, project),
    argsSpec: (project) => ipcRenderer.invoke(IPC.scriptsArgsSpec, project),
    read: (project, file) => ipcRenderer.invoke(IPC.scriptsRead, project, file),
    readImage: (project, file) => ipcRenderer.invoke(IPC.scriptsReadImage, project, file),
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
    exportProject: (name) => ipcRenderer.invoke(IPC.scriptsExportProject, name),
    runTest: (request) => ipcRenderer.invoke(IPC.scriptsRunTest, request),
    stopTest: () => ipcRenderer.invoke(IPC.scriptsStopTest),
    onTestLog: (cb) => subscribe(IPC.scriptsTestLog, cb)
  },

  ai: {
    getConfig: () => ipcRenderer.invoke(IPC.aiGetConfig),
    setConfig: (config) => ipcRenderer.invoke(IPC.aiSetConfig, config),
    test: (config) => ipcRenderer.invoke(IPC.aiTest, config),
    chat: (request) => ipcRenderer.invoke(IPC.aiChat, request),
    abort: (id) => ipcRenderer.invoke(IPC.aiAbort, id),
    onStream: (cb) => subscribe(IPC.aiStream, cb)
  },

  terminal: {
    open: (serial, cols, rows) => ipcRenderer.invoke(IPC.terminalOpen, serial, cols, rows),
    write: (id, data) => ipcRenderer.send(IPC.terminalWrite, id, data),
    resize: (id, cols, rows) => ipcRenderer.send(IPC.terminalResize, id, cols, rows),
    close: (id) => ipcRenderer.send(IPC.terminalClose, id),
    onData: (cb) => subscribe(IPC.terminalData, cb),
    onExit: (cb) => subscribe(IPC.terminalExit, cb)
  },

  tasks: {
    snapshot: () => ipcRenderer.invoke(IPC.tasksSnapshot),
    getConfig: () => ipcRenderer.invoke(IPC.tasksConfigGet),
    setConfig: (config) => ipcRenderer.invoke(IPC.tasksConfigSet, config),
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
    renameDevice: (from, to) => ipcRenderer.invoke(IPC.tasksRenameDevice, from, to),
    removeDevice: (serial) => ipcRenderer.invoke(IPC.tasksRemoveDevice, serial),
    exportLog: (id, serial) => ipcRenderer.invoke(IPC.tasksExportLog, id, serial)
  },

  windows: {
    openPopout: (serial) => ipcRenderer.invoke(IPC.windowPopout, serial),
    openPage: (page) => ipcRenderer.invoke(IPC.windowPage, page),
    openSettings: (tab) => ipcRenderer.invoke(IPC.windowSettings, tab),
    onOpenSettings: (cb) => subscribe(IPC.uiOpenSettings, cb),
    setAspectRatio: (ratio, extraHeight) => ipcRenderer.invoke(IPC.windowAspect, ratio, extraHeight)
  },

  dialogs: {
    pickFile: (options) => ipcRenderer.invoke(IPC.dialogPickFile, options)
  },

  adb: {
    get: () => ipcRenderer.invoke(IPC.adbGet),
    set: (config) => ipcRenderer.invoke(IPC.adbSet, config),
    test: (config) => ipcRenderer.invoke(IPC.adbTest, config),
    restartServer: () => ipcRenderer.invoke(IPC.adbRestart)
  },

  tray: {
    get: () => ipcRenderer.invoke(IPC.trayGet),
    set: (prefs) => ipcRenderer.invoke(IPC.traySet, prefs)
  },

  i18n: {
    setLocale: (locale) => ipcRenderer.invoke(IPC.i18nSetLocale, locale)
  },

  appearance: {
    setZoomFactor: (factor) => webFrame.setZoomFactor(factor)
  },

  companion: {
    createInvite: (serial) => ipcRenderer.invoke(IPC.companionCreateInvite, serial),
    status: () => ipcRenderer.invoke(IPC.companionStatus),
    onRelayChange: (cb) => subscribe(IPC.companionRelayChanged, cb),
    reclaim: (serial) => ipcRenderer.invoke(IPC.companionReclaim, serial),
    getConfig: () => ipcRenderer.invoke(IPC.companionGetConfig),
    setConfig: (config) => ipcRenderer.invoke(IPC.companionSetConfig, config)
  }
}

contextBridge.exposeInMainWorld('scrctl', api)
