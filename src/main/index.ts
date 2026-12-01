import { app, BrowserWindow, dialog, ipcMain, nativeImage, shell } from 'electron'
import { join } from 'node:path'
import { AiStore } from './ai'
import { registerAiIpc, systemCrypto } from './aiIpc'
import { changeMainLocale, initMainLocale, onMainLocaleChange } from './i18n'
import { createScriptLibrary, ScriptLibrary } from './scripts'
import { readWorkspace, validateWorkspace, writeWorkspace } from './workspace'
import { tr } from '../shared/i18n.ts'
import { IPC } from '../shared/ipc'
import type { StreamOptions } from '../shared/stream'
import type {
  AppPage,
  AppPageRequest,
  BatchRequest,
  ControlEvent,
  StreamProfile,
  TaskLogLevel
} from '../shared/types'
import {
  adbInfo,
  captureScreenshot,
  getAdbConfig,
  initAdbConfig,
  onAdbConfigChange,
  openDeviceStream,
  restartAdbServer,
  runAdb,
  setAdbConfig,
  spawnAdb,
  testAdbServer
} from './adb'
import { parseAdbConfig } from '../shared/adb'
import { runBatch } from './batch'
import { DeviceManager } from './devices'
import { listDeviceEncoders } from './scrcpy/encoders'
import { jsrunnerFile, nativeLibsDir } from './scrcpy/binary'
import { StreamManager } from './scrcpy/manager'
import { startStatsSampler } from './system'
import { demoTasks } from './tasks/demo'
import { registerTaskIpc } from './tasks/ipc'
import { runScriptTest, stopScriptTest } from './scriptTest'
import { DeviceRuns } from './tasks/deviceRuns'
import { JsRunner } from './tasks/jsRunner'
import { DeviceNatives } from './tasks/nativeLibs'
import { TaskManager } from './tasks/manager'
import { getTaskConfig, initTaskConfig } from './tasks/config'
import { TerminalManager } from './terminal'
import { MockRunner, type TaskRunner } from './tasks/runner'

const devices = new DeviceManager()
/** how long quitting waits for stopped runs to clean up on their devices */
const STOP_GRACE_MS = 8000
/** how long scheduled tasks wait for the first device list before they go on without it */
const DEVICE_LIST_WAIT_MS = 15_000
const streams = new StreamManager()
const terminals = new TerminalManager({
  openStream: (serial, service) => openDeviceStream(serial, service),
  devices: () => devices.list()
})
/** windows whose terminal session is closed when they are destroyed */
const terminalOwners = new Set<number>()
let scripts!: ScriptLibrary
/** where the chosen script library workspace is remembered */
let workspaceFile = ''
/** folders the user has picked in a dialog; only those can become the workspace, the page cannot name a path itself */
const pickedWorkspaces = new Set<string>()
let tasks!: TaskManager
let runner!: TaskRunner
/** one engine per device, shared by scheduled tasks and the script editor */
const engineRuns = new DeviceRuns()
let mainWindow: BrowserWindow | null = null
const popouts = new Map<string, BrowserWindow>()
const pages = new Map<AppPage, BrowserWindow>()

/**
 * `npm run dev` runs inside the stock Electron app, so the Dock and window icon would be Electron's.
 * electron-builder reads build/icon.png only when packaging, so the dev run sets it by hand.
 * A packaged app has the icon built in.
 */
const devIcon = app.isPackaged ? undefined : nativeImage.createFromPath(join(app.getAppPath(), 'build', 'icon.png'))

function createWindow(options: Electron.BrowserWindowConstructorOptions, route: string): BrowserWindow {
  const win = new BrowserWindow({
    backgroundColor: '#0B0F1A',
    show: false,
    ...(devIcon && !devIcon.isEmpty() ? { icon: devIcon } : {}),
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
  // minWidth = sidebar (256) + toolbar padding (48) + the toolbar's unwrapped controls (~1064) plus some
  // slack for dynamic labels (running-task count); re-measure when adding toolbar buttons
  mainWindow = createWindow(
    { width: 1440, height: 900, minWidth: 1400, minHeight: 640, useContentSize: true, title: 'scrctl' },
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

const pageTitle = (page: AppPage): string => tr(`page.${page}`)

const PAGE_SIZE: Record<AppPage, Electron.BrowserWindowConstructorOptions> = {
  tasks: { width: 1180, height: 740, minWidth: 960, minHeight: 560 },
  scripts: { width: 1280, height: 800, minWidth: 960, minHeight: 600 }
}

function openPage(page: AppPage): void {
  const existing = pages.get(page)
  if (existing && !existing.isDestroyed()) {
    existing.focus()
    return
  }
  const win = createWindow(
    { ...PAGE_SIZE[page], title: pageTitle(page) },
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
  ipcMain.handle(IPC.devicesListEncoders, async (_e, serials?: string[], force?: boolean) => {
    const wanted = Array.isArray(serials) ? new Set(serials.map(String)) : null
    const online = (await devices.list()).filter(
      (device) => device.state === 'online' && (!wanted || wanted.has(device.serial))
    )
    return listDeviceEncoders(
      online.map((device) => ({ serial: device.serial, model: device.model })),
      Boolean(force)
    )
  })
  ipcMain.handle(IPC.devicesListApps, (e, serial: string, request: AppPageRequest) =>
    streams.listApps(e.sender, String(serial), request)
  )
  ipcMain.handle(IPC.devicesBatch, (e, req: BatchRequest) => {
    // disconnecting is the user's decision: the device must not be reconnected behind their back
    if (req.action === 'disconnect') devices.unwatchWifi(req.serials)
    return runBatch(req, (progress) => {
      if (!e.sender.isDestroyed()) e.sender.send(IPC.devicesBatchProgress, progress)
    })
  })
  ipcMain.handle(IPC.devicesScreenshot, async (_e, serial: string) => {
    const id = String(serial || '')
    const device = devices.list().find((item) => item.serial === id)
    if (!device || device.state !== 'online') throw new Error(tr('studio.title.needDevice'))
    const png = await captureScreenshot(id)
    return png.buffer.slice(png.byteOffset, png.byteOffset + png.byteLength)
  })

  ipcMain.handle(IPC.streamStart, (e, serial: string, profile: StreamProfile, options?: Partial<StreamOptions>) => {
    streams.start(e.sender, String(serial), profile, options)
  })
  ipcMain.handle(IPC.streamStop, (e, serial: string, profile: StreamProfile) => {
    streams.stop(e.sender, String(serial), profile)
  })
  ipcMain.handle(IPC.streamVisible, (e, serial: string, profile: StreamProfile, visible: boolean) => {
    streams.setVisible(e.sender, String(serial), profile, Boolean(visible))
  })
  ipcMain.handle(IPC.streamKeyFrame, (e, serial: string, profile: StreamProfile) => {
    streams.requestKeyFrame(e.sender, String(serial), profile)
  })
  ipcMain.handle(
    IPC.controlSend,
    (_e, targets: { serial: string; profile: StreamProfile }[], event: ControlEvent, mirror?: boolean) =>
      streams.send(targets, event, Boolean(mirror))
  )
  ipcMain.handle(IPC.controlGroupSync, (_e, enabled: boolean, serials: string[]) =>
    streams.setGroupSync(Boolean(enabled), Array.isArray(serials) ? serials.map(String) : [])
  )

  ipcMain.handle(IPC.scriptsWorkspace, () => scripts.getRoot())
  ipcMain.handle(IPC.scriptsPickWorkspace, async (e) => {
    const picked = await showOpen(e.sender, {
      title: tr('dialog.pickWorkspace'),
      buttonLabel: tr('dialog.useWorkspace'),
      properties: ['openDirectory', 'createDirectory']
    })
    if (!picked[0]) return null
    pickedWorkspaces.add(picked[0])
    return picked[0]
  })
  ipcMain.handle(IPC.scriptsSetWorkspace, async (_e, path: string) => {
    if (typeof path !== 'string' || !pickedWorkspaces.has(path)) throw new Error(tr('script.notDirectory'))
    const real = await validateWorkspace(path)
    if (real === scripts.getRoot()) return
    writeWorkspace(workspaceFile, real)
    scripts.setRoot(real)
    broadcast(IPC.scriptsWorkspaceChanged, real)
  })
  ipcMain.handle(IPC.scriptsList, () => scripts.listProjects())
  ipcMain.handle(IPC.scriptsTree, (_e, project: string) => scripts.readTree(String(project)))
  ipcMain.handle(IPC.scriptsArgsSpec, (_e, project: string) => scripts.readArgsSpec(String(project)))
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
    const picked = await showOpen(e.sender, { title: tr('dialog.importProject'), properties: ['openDirectory'] })
    return picked[0] ? scripts.importProject(picked[0]) : null
  })
  ipcMain.handle(IPC.scriptsImportFiles, async (e, project: string) => {
    const picked = await showOpen(e.sender, {
      title: tr('dialog.importFiles'),
      properties: ['openFile', 'multiSelections'],
      filters: [{ name: tr('dialog.scriptFiles'), extensions: ['js', 'json', 'yaml', 'yml', 'txt'] }]
    })
    return picked.length ? scripts.importFiles(String(project), picked) : null
  })
  ipcMain.handle(IPC.scriptsRunTest, async (e, raw: { project?: unknown; entry?: unknown; serial?: unknown }) => {
    const win = BrowserWindow.fromWebContents(e.sender)
    const send = (level: TaskLogLevel, text: string): void => {
      if (win && !win.isDestroyed()) win.webContents.send(IPC.scriptsTestLog, { level, text })
    }
    const onClosed = (): void => stopScriptTest()
    win?.once('closed', onClosed)
    try {
      return await runScriptTest(
        { project: String(raw?.project ?? ''), entry: String(raw?.entry ?? ''), serial: String(raw?.serial ?? '') },
        runner,
        send,
        engineRuns
      )
    } finally {
      win?.removeListener('closed', onClosed)
    }
  })
  ipcMain.handle(IPC.scriptsStopTest, () => stopScriptTest())
  ipcMain.handle(IPC.terminalOpen, async (e, serial: unknown, cols: unknown, rows: unknown) => {
    const sender = e.sender
    const owner = sender.id
    if (!terminalOwners.has(owner)) {
      terminalOwners.add(owner)
      sender.once('destroyed', () => {
        terminalOwners.delete(owner)
        terminals.closeOwner(owner)
      })
    }
    const send = (channel: string, payload: unknown): void => {
      if (!sender.isDestroyed()) sender.send(channel, payload)
    }
    return terminals.open(owner, String(serial ?? ''), Number(cols), Number(rows), {
      data: (id, data) => send(IPC.terminalData, { id, data }),
      exit: (id, code) => send(IPC.terminalExit, { id, code })
    })
  })
  ipcMain.on(IPC.terminalWrite, (e, id: unknown, data: unknown) =>
    terminals.write(e.sender.id, Number(id), String(data))
  )
  ipcMain.on(IPC.terminalResize, (e, id: unknown, cols: unknown, rows: unknown) =>
    terminals.resize(e.sender.id, Number(id), Number(cols), Number(rows))
  )
  ipcMain.on(IPC.terminalClose, (e, id: unknown) => terminals.close(e.sender.id, Number(id)))
  ipcMain.handle(IPC.scriptsExportProject, async (e, name: string) => {
    const picked = await showOpen(e.sender, {
      title: tr('dialog.pickExport'),
      buttonLabel: tr('dialog.exportHere'),
      properties: ['openDirectory', 'createDirectory']
    })
    return picked[0] ? scripts.exportProject(String(name), picked[0]) : null
  })

  ipcMain.handle(IPC.adbGet, () => ({ config: getAdbConfig(), info: adbInfo() }))
  ipcMain.handle(IPC.adbSet, (_e, config: unknown) => setAdbConfig(config))
  ipcMain.handle(IPC.adbTest, async (_e, config: unknown) => {
    const parsed = parseAdbConfig(config)
    if ('error' in parsed) return { ok: false, error: parsed.error }
    return { ok: true, result: await testAdbServer(parsed.config) }
  })
  // the device tracking reconnects by itself when the server goes away and comes back
  ipcMain.handle(IPC.adbRestart, () => restartAdbServer())

  ipcMain.handle(IPC.i18nSetLocale, (_e, locale: unknown) => changeMainLocale(locale))

  ipcMain.handle(IPC.windowPopout, (_e, serial: string) => openPopout(String(serial)))
  ipcMain.handle(IPC.windowPage, (_e, page: AppPage) => openPage(page))
  // another window asks for the settings, which live in the main window
  ipcMain.handle(IPC.windowSettings, (_e, tab?: unknown) => {
    const win = mainWindow
    if (!win || win.isDestroyed()) return
    if (win.isMinimized()) win.restore()
    win.show()
    win.focus()
    win.webContents.send(IPC.uiOpenSettings, typeof tab === 'string' ? tab : null)
  })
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
  if (devIcon && !devIcon.isEmpty()) app.dock?.setIcon(devIcon)
  initMainLocale(join(app.getPath('userData'), 'locale.json'), app.getLocale())
  // the titles of the open task and script windows follow the language
  onMainLocaleChange(() => {
    for (const [page, win] of pages) if (!win.isDestroyed()) win.setTitle(pageTitle(page))
    tasks.refresh()
  })
  initAdbConfig(join(app.getPath('userData'), 'adb.json'))
  workspaceFile = join(app.getPath('userData'), 'scripts-workspace.json')
  scripts = createScriptLibrary(readWorkspace(workspaceFile))
  const mock = process.env.SCRCTL_MOCK === '1'
  // SCRCTL_MOCK only simulates runs. Otherwise JsRunner executes the script on the device.
  runner = mock
    ? new MockRunner()
    : new JsRunner({
        adb: { run: runAdb, spawn: spawnAdb },
        jarFile: jsrunnerFile(),
        natives: new DeviceNatives({ adb: { run: runAdb }, root: nativeLibsDir() }),
        scriptsRoot: () => scripts.getRoot()
      })
  initTaskConfig(join(app.getPath('userData'), 'tasks-config.json'))
  tasks = new TaskManager({
    maxConcurrent: getTaskConfig().maxConcurrent,
    // the demo never touches the real task file
    file: mock ? null : join(app.getPath('userData'), 'tasks.json'),
    runner,
    devices: engineRuns,
    waitForDevices: !mock,
    // demo devices do not exist in adb, so liveness cannot be judged from it
    listOnline: async () => (mock ? null : devices.list().filter((d) => d.state === 'online').map((d) => d.serial)),
    scriptExists: async (project, entry) => mock || (await scripts.readFile(project, entry).then(() => true, () => false))
  })
  if (mock) {
    const demo = demoTasks(new Date())
    for (const task of demo.tasks) tasks.save(task)
    tasks.autostartWhenReady(demo.autostart)
  }
  const ai = new AiStore(join(app.getPath('userData'), 'ai.json'), systemCrypto)
  ai.load()
  registerAiIpc(ai)
  registerIpc()
  registerTaskIpc(tasks, broadcast)
  tasks.start()
  devices.on('changed', (list) => broadcast(IPC.devicesChanged, list))
  // scheduled tasks wait for the first device list; if adb never answers, go on without it after a while
  devices.once('loaded', () => tasks.markDevicesLoaded())
  setTimeout(() => tasks.markDevicesLoaded(), DEVICE_LIST_WAIT_MS).unref()
  devices.start()
  // another adb server (or executable): the streams belong to the old one, the device list has to be rebuilt
  onAdbConfigChange(() => {
    streams.stopAll()
    terminals.closeAll()
    devices.restart()
  })
  const stopSampler = startStatsSampler(2000, () => streams.takeTraffic(), (stats) =>
    broadcast(IPC.systemStats, stats)
  )
  let quitting = false
  app.on('before-quit', (event) => {
    if (quitting) return
    quitting = true
    event.preventDefault()
    stopSampler()
    devices.stop()
    streams.stopAll()
    terminals.closeAll()
    tasks.shutdown()
    // a stopped run kills its engine on the device and removes its folder; let that finish before exiting,
    // but not forever (a device that is gone cannot answer)
    const grace = new Promise<void>((resolve) => {
      setTimeout(resolve, STOP_GRACE_MS).unref()
    })
    void Promise.race([runner.settle?.() ?? Promise.resolve(), grace]).finally(() => app.quit())
  })

  createMainWindow()
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createMainWindow()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
