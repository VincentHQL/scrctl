import { app, BrowserWindow, dialog, ipcMain, shell } from 'electron'
import { join } from 'node:path'
import { createScriptLibrary, ScriptLibrary } from './scripts'
import { IPC } from '../shared/ipc'
import type {
  AppPage,
  BatchRequest,
  ControlEvent,
  StreamProfile
} from '../shared/types'
import { runBatch } from './batch'
import { DeviceManager } from './devices'
import { StreamManager } from './scrcpy/manager'
import { startStatsSampler } from './system'
import { demoTasks } from './tasks/demo'
import { registerTaskIpc } from './tasks/ipc'
import { TaskManager } from './tasks/manager'
import { MockRunner, UnavailableRunner } from './tasks/runner'

const devices = new DeviceManager()
const streams = new StreamManager()
let scripts!: ScriptLibrary
let tasks!: TaskManager
let mainWindow: BrowserWindow | null = null
const popouts = new Map<string, BrowserWindow>()
const pages = new Map<AppPage, BrowserWindow>()

function createWindow(options: Electron.BrowserWindowConstructorOptions, route: string): BrowserWindow {
  const win = new BrowserWindow({
    backgroundColor: '#0B0F1A',
    show: false,
    ...options,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  })
  win.once('ready-to-show', () => win.show())

  // never let the app window navigate away or open arbitrary windows
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/.test(url)) void shell.openExternal(url)
    return { action: 'deny' }
  })

  const devUrl = process.env['ELECTRON_RENDERER_URL']
  if (devUrl) {
    void win.loadURL(`${devUrl}#${route}`)
  } else {
    void win.loadFile(join(__dirname, '../renderer/index.html'), { hash: route })
  }
  return win
}

/**
 * `SCRCTL_BENCH=20,50,100 npm run dev` runs the WebCodecs decode benchmark in a window,
 * prints the results to the terminal and quits.
 */
function runBenchmark(counts: string): void {
  const win = createWindow({ width: 900, height: 600, title: 'scrctl bench' }, `/bench?auto=${counts}`)
  win.webContents.on('console-message', (...args: unknown[]) => {
    const first = args[0] as { message?: string } | undefined
    const message = typeof first?.message === 'string' ? first.message : String(args[2] ?? '')
    if (!/^BENCH/.test(message)) return
    console.log(message)
    if (message === 'BENCH_DONE') app.quit()
  })
}

function createMainWindow(): void {
  const bench = process.env.SCRCTL_BENCH
  if (bench) {
    runBenchmark(bench)
    return
  }
  mainWindow = createWindow(
    { width: 1440, height: 900, minWidth: 1100, minHeight: 640, title: 'scrctl' },
    '/'
  )
  mainWindow.on('closed', () => {
    mainWindow = null
  })
}

function openPopout(serial: string): void {
  const existing = popouts.get(serial)
  if (existing && !existing.isDestroyed()) {
    existing.focus()
    return
  }
  const win = createWindow(
    { width: 420, height: 800, minWidth: 240, minHeight: 240, title: serial },
    `/popout/${encodeURIComponent(serial)}`
  )
  popouts.set(serial, win)
  win.on('closed', () => popouts.delete(serial))
}

const PAGE_TITLES: Record<AppPage, string> = {
  tasks: '任务调度',
  scripts: '脚本库',
  assistant: 'AI 助手'
}

const PAGE_SIZE: Record<AppPage, Electron.BrowserWindowConstructorOptions> = {
  tasks: { width: 1180, height: 740, minWidth: 960, minHeight: 560 },
  scripts: { width: 1280, height: 800, minWidth: 960, minHeight: 600 },
  assistant: { width: 420, height: 720, minWidth: 360, minHeight: 480 }
}

function openPage(page: AppPage): void {
  const existing = pages.get(page)
  if (existing && !existing.isDestroyed()) {
    existing.focus()
    return
  }
  const win = createWindow(
    { ...PAGE_SIZE[page], title: PAGE_TITLES[page] },
    `/page/${page}`
  )
  pages.set(page, win)
  win.on('closed', () => pages.delete(page))
}

function broadcast(channel: string, payload: unknown): void {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) win.webContents.send(channel, payload)
  }
}

async function showOpen(sender: Electron.WebContents, options: Electron.OpenDialogOptions): Promise<string[]> {
  const win = BrowserWindow.fromWebContents(sender)
  const result = await (win ? dialog.showOpenDialog(win, options) : dialog.showOpenDialog(options))
  return result.canceled ? [] : result.filePaths
}

function registerIpc(): void {
  ipcMain.handle(IPC.devicesList, () => devices.list())
  ipcMain.handle(IPC.devicesConnectWifi, (_e, address: string) => devices.connectWifi(String(address)))
  ipcMain.handle(IPC.devicesPair, (_e, address: string, code: string) =>
    devices.pair(String(address), String(code))
  )
  ipcMain.handle(IPC.devicesProbe, (_e, host: string, port: number) => devices.probe(String(host), Number(port)))
  ipcMain.handle(IPC.devicesDiscover, () => devices.discover())
  ipcMain.handle(IPC.devicesAdbStatus, () => devices.adbStatus())
  ipcMain.handle(IPC.devicesBatch, (e, req: BatchRequest) =>
    runBatch(req, (progress) => {
      if (!e.sender.isDestroyed()) e.sender.send(IPC.devicesBatchProgress, progress)
    })
  )

  ipcMain.handle(IPC.streamStart, (e, serial: string, profile: StreamProfile) => {
    streams.start(e.sender, String(serial), profile)
  })
  ipcMain.handle(IPC.streamStop, (e, serial: string, profile: StreamProfile) => {
    streams.stop(e.sender, String(serial), profile)
  })
  ipcMain.handle(IPC.streamVisible, (e, serial: string, profile: StreamProfile, visible: boolean) => {
    streams.setVisible(e.sender, String(serial), profile, Boolean(visible))
  })
  ipcMain.handle(
    IPC.controlSend,
    (_e, targets: { serial: string; profile: StreamProfile }[], event: ControlEvent, mirror?: boolean) =>
      streams.send(targets, event, Boolean(mirror))
  )
  ipcMain.handle(IPC.controlGroupSync, (_e, enabled: boolean, serials: string[]) =>
    streams.setGroupSync(Boolean(enabled), Array.isArray(serials) ? serials.map(String) : [])
  )

  ipcMain.handle(IPC.scriptsList, () => scripts.listProjects())
  ipcMain.handle(IPC.scriptsTree, (_e, project: string) => scripts.readTree(String(project)))
  ipcMain.handle(IPC.scriptsRead, (_e, project: string, file: string) =>
    scripts.readFile(String(project), String(file))
  )
  ipcMain.handle(IPC.scriptsWrite, (_e, project: string, file: string, content: string) =>
    scripts.writeFile(String(project), String(file), String(content))
  )
  ipcMain.handle(IPC.scriptsCreateFile, (_e, project: string, file: string) =>
    scripts.createFile(String(project), String(file))
  )
  ipcMain.handle(IPC.scriptsCreateFolder, (_e, project: string, folder: string) =>
    scripts.createFolder(String(project), String(folder))
  )
  ipcMain.handle(IPC.scriptsCreateProject, (_e, name: string) => scripts.createProject(String(name)))
  ipcMain.handle(IPC.scriptsRename, (_e, project: string, from: string, to: string) =>
    scripts.rename(String(project), String(from), String(to))
  )
  ipcMain.handle(IPC.scriptsRemove, (_e, project: string, target: string) =>
    scripts.remove(String(project), String(target))
  )
  ipcMain.handle(IPC.scriptsDeleteProject, (_e, name: string) => scripts.deleteProject(String(name)))
  ipcMain.handle(IPC.scriptsRenameProject, (_e, from: string, to: string) =>
    scripts.renameProject(String(from), String(to))
  )
  ipcMain.handle(IPC.scriptsDuplicateProject, (_e, name: string) => scripts.duplicateProject(String(name)))
  // the main process opens the dialogs itself, so the page never hands over arbitrary disk paths
  ipcMain.handle(IPC.scriptsImportProject, async (e) => {
    const picked = await showOpen(e.sender, { title: '导入工程文件夹', properties: ['openDirectory'] })
    return picked[0] ? scripts.importProject(picked[0]) : null
  })
  ipcMain.handle(IPC.scriptsImportFiles, async (e, project: string) => {
    const picked = await showOpen(e.sender, {
      title: '导入脚本文件',
      properties: ['openFile', 'multiSelections'],
      filters: [{ name: '脚本文件', extensions: ['js', 'json', 'yaml', 'yml', 'txt'] }]
    })
    return picked.length ? scripts.importFiles(String(project), picked) : null
  })
  ipcMain.handle(IPC.scriptsExportProject, async (e, name: string) => {
    const picked = await showOpen(e.sender, {
      title: '选择导出位置',
      buttonLabel: '导出到此处',
      properties: ['openDirectory', 'createDirectory']
    })
    return picked[0] ? scripts.exportProject(String(name), picked[0]) : null
  })

  ipcMain.handle(IPC.windowPopout, (_e, serial: string) => openPopout(String(serial)))
  ipcMain.handle(IPC.windowPage, (_e, page: AppPage) => openPage(page))
  ipcMain.handle(IPC.windowAspect, (e, ratio: number, extraHeight: number) => {
    const r = Number(ratio)
    const extra = Math.max(0, Number(extraHeight) || 0)
    if (!Number.isFinite(r) || r <= 0) return
    const win = BrowserWindow.fromWebContents(e.sender)
    if (!win) return
    win.setAspectRatio(r, { width: 0, height: extra })
    // a fixed minimum height would fight the locked ratio (e.g. landscape devices), so derive it from the ratio
    const [w, h] = win.getSize()
    const [cw, ch] = win.getContentSize()
    const minContentWidth = 240
    win.setMinimumSize(minContentWidth + (w - cw), Math.round(minContentWidth / r) + extra + (h - ch))
  })
  ipcMain.handle(
    IPC.dialogPickFile,
    async (e, options: { title?: string; filters?: { name: string; extensions: string[] }[] }) => {
      const win = BrowserWindow.fromWebContents(e.sender)
      const result = await (win
        ? dialog.showOpenDialog(win, { ...options, properties: ['openFile'] })
        : dialog.showOpenDialog({ ...options, properties: ['openFile'] }))
      return result.canceled ? null : (result.filePaths[0] ?? null)
    }
  )
}

app.whenReady().then(() => {
  scripts = createScriptLibrary(join(app.getPath('userData'), 'scripts'))
  const mock = process.env.SCRCTL_MOCK === '1'
  tasks = new TaskManager({
    // the demo never touches the real task file
    file: mock ? null : join(app.getPath('userData'), 'tasks.json'),
    // until a script engine is wired in, only the demo can actually "run" tasks
    runner: mock ? new MockRunner() : new UnavailableRunner(),
    // demo devices do not exist in adb, so liveness cannot be judged from it
    listOnline: async () => (mock ? null : devices.list().filter((d) => d.state === 'online').map((d) => d.serial)),
    scriptExists: async (project, entry) => mock || (await scripts.readFile(project, entry).then(() => true, () => false))
  })
  if (mock) {
    const demo = demoTasks(new Date())
    for (const task of demo.tasks) tasks.save(task)
    tasks.autostartWhenReady(demo.autostart)
  }
  registerIpc()
  registerTaskIpc(tasks, broadcast)
  tasks.start()
  devices.on('changed', (list) => broadcast(IPC.devicesChanged, list))
  devices.start()
  const stopSampler = startStatsSampler(2000, () => streams.takeTraffic(), (stats) =>
    broadcast(IPC.systemStats, stats)
  )
  app.on('before-quit', () => {
    stopSampler()
    devices.stop()
    streams.stopAll()
    tasks.shutdown()
  })

  createMainWindow()
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createMainWindow()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
