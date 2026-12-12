import { defineStore } from 'pinia'
import { computed, ref, watch } from 'vue'
import type { ScriptImportResult, ScriptNode, ScriptProject } from '@shared/types'
import { t, tn } from '@/i18n'
import { useUiStore } from '@/stores/ui'
import { loadJson, saveJson } from '@/stores/storage'

/** sizes of the resizable studio panels, in CSS pixels */
export interface StudioLayout {
  /** width of the explorer, search and docs panel */
  left: number
  /** width of the AI assistant panel */
  right: number
  /** height of the console panel */
  bottom: number
}

export const STUDIO_LAYOUT_DEFAULTS: StudioLayout = { left: 240, right: 280, bottom: 160 }
const LAYOUT_KEY = 'scrctl.studio.layout'

function savedLayout(): StudioLayout {
  const saved = loadJson<Partial<Record<keyof StudioLayout, unknown>>>(LAYOUT_KEY, {})
  const pick = (key: keyof StudioLayout): number => {
    const value = saved[key]
    return typeof value === 'number' && Number.isFinite(value) ? value : STUDIO_LAYOUT_DEFAULTS[key]
  }
  return { left: pick('left'), right: pick('right'), bottom: pick('bottom') }
}

export type LogLevel = 'INFO' | 'SUCCESS' | 'WARNING'
export type StudioActivity = 'explorer' | 'search' | 'docs' | 'graphic'
/** temporary wider left panel while the graphic helper is open */
const GRAPHIC_LEFT_MIN = 420
export type ConsoleTab = 'problems' | 'output' | 'debug' | 'terminal'
/** What the script library window shows: a prompt to pick the workspace, the project list, or the editor of one project. */
export type StudioStage = 'loading' | 'noWorkspace' | 'projects' | 'editing'

export interface LogEntry {
  id: number
  time: string
  level: LogLevel
  message: string
}

export interface ScriptTab {
  id: string
  project: string
  path: string
  name: string
  /** Text editors use `text`; template images open as a read-only data-URL preview. */
  kind: 'text' | 'image'
  content: string
  saved: string
}

const IMAGE_EXT = /\.(png|jpe?g|webp|gif|bmp)$/i

export function isImagePath(path: string): boolean {
  return IMAGE_EXT.test(path)
}

export interface ScriptProblem {
  line: number
  col: number
  severity: 'error' | 'warning' | 'info' | 'hint'
  message: string
}

export interface ScriptSelection {
  text: string
  startLine: number
  endLine: number
}

/** What a test run left behind: its result, and every log line the engine sent (prefixed with its level). */
export interface TestOutcome {
  ok: boolean
  result: string
  lines: string[]
}

export interface ScriptFileRef {
  project: string
  path: string
  name: string
}

function tabKey(project: string, path: string): string {
  return `${project}::${path}`
}

function baseName(path: string): string {
  return path.split('/').pop() ?? path
}

export function scriptError(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error)
  const wrapped = raw.match(/Error: ([\s\S]*)$/)
  return wrapped?.[1] ?? raw
}

export function languageOf(path: string): string {
  if (isImagePath(path)) return t('studio.imagePreview')
  if (path.endsWith('.js')) return 'JavaScript'
  if (path.endsWith('.json')) return 'JSON'
  if (path.endsWith('.yaml') || path.endsWith('.yml')) return 'YAML'
  return t('studio.plainText')
}

function walk(nodes: ScriptNode[], project: string, into: ScriptFileRef[]): void {
  for (const node of nodes) {
    if (node.kind === 'file') into.push({ project, path: node.path, name: node.name })
    else if (node.children) walk(node.children, project, into)
  }
}

export const useScriptsStore = defineStore('scripts', () => {
  const projects = ref<ScriptProject[]>([])
  const trees = ref<Record<string, ScriptNode[]>>({})
  const workspace = ref<string | null>(null)
  const stage = ref<StudioStage>('loading')
  /** why the project list could not be read (for example the workspace folder is gone), empty when it could */
  const loadError = ref('')
  const tabs = ref<ScriptTab[]>([])
  const activeId = ref<string | null>(null)
  const activeProject = ref<string | null>(null)
  const logs = ref<LogEntry[]>([])
  const output = ref<LogEntry[]>([])
  const problems = ref<ScriptProblem[]>([])
  const cursor = ref({ line: 1, col: 1 })
  /** the selected text of the open editor, null when nothing is selected */
  const selection = ref<ScriptSelection | null>(null)
  /** a change of the text that did not come from the keyboard (the assistant): the editor of that tab replaces its text */
  const externalEdit = ref<{ id: string; text: string; token: number } | null>(null)
  let externalToken = 0
  const jump = ref<{ line: number; col: number; token: number } | null>(null)
  let jumpToken = 0
  const showLeft = ref(true)
  const showBottom = ref(true)
  const showRight = ref(true)
  const bottomMaximized = ref(false)
  const layout = ref<StudioLayout>(savedLayout())
  watch(layout, (value) => saveJson(LAYOUT_KEY, value), { deep: true })
  /** back to the default size of one panel */
  function resetLayout(key: keyof StudioLayout): void {
    layout.value[key] = STUDIO_LAYOUT_DEFAULTS[key]
  }
  const consoleTab = ref<ConsoleTab>('debug')
  const activity = ref<StudioActivity>('explorer')
  /** left width remembered when entering the graphic tab, restored when leaving */
  let leftBeforeGraphic: number | null = null
  const deviceSerial = ref<string | null>(null)
  const searchQuery = ref('')
  /** a test run from the editor is on a device right now */
  const testing = ref(false)
  let logSeq = 0
  let stopTestLog: (() => void) | null = null
  /** collects the log lines of the test run in progress, for whoever started it */
  let testCapture: string[] | null = null

  const activeTab = computed(() => tabs.value.find((tab) => tab.id === activeId.value) ?? null)
  const errorCount = computed(() => problems.value.filter((item) => item.severity === 'error').length)
  const warningCount = computed(() => problems.value.filter((item) => item.severity === 'warning').length)
  const files = computed<ScriptFileRef[]>(() => {
    const list: ScriptFileRef[] = []
    for (const project of projects.value) walk(trees.value[project.name] ?? [], project.name, list)
    return list
  })

  function dirty(tab: ScriptTab): boolean {
    if (tab.kind === 'image') return false
    return tab.content !== tab.saved
  }

  function hasUnsaved(): boolean {
    return tabs.value.some(dirty)
  }

  function log(target: 'debug' | 'output', level: LogLevel, message: string): void {
    const now = new Date()
    const entry: LogEntry = {
      id: ++logSeq,
      time: `${now.toTimeString().slice(0, 8)}.${String(now.getMilliseconds()).padStart(3, '0')}`,
      level,
      message
    }
    if (target === 'debug') logs.value.push(entry)
    else output.value.push(entry)
  }

  function clearLogs(): void {
    if (consoleTab.value === 'output') output.value = []
    else if (consoleTab.value === 'debug') logs.value = []
  }

  async function refreshTree(project: string): Promise<void> {
    trees.value = { ...trees.value, [project]: await window.scrctl.scripts.tree(project) }
  }

  /** Scans the workspace for projects; the file tree of a project is only read when it is opened. */
  async function load(): Promise<void> {
    projects.value = await window.scrctl.scripts.list()
  }

  /** Drops everything that belongs to the project being edited. */
  function resetEditor(): void {
    tabs.value = []
    activeId.value = null
    activeProject.value = null
    trees.value = {}
    problems.value = []
    selection.value = null
    cursor.value = { line: 1, col: 1 }
  }

  /** Shows the project list (rescanning the workspace), or the workspace prompt when none is set. */
  async function showProjects(): Promise<void> {
    loadError.value = ''
    if (!workspace.value) {
      projects.value = []
      stage.value = 'noWorkspace'
      return
    }
    stage.value = 'projects'
    try {
      await load()
    } catch (error) {
      projects.value = []
      loadError.value = scriptError(error)
    }
  }

  /** Opens a project for editing: reads its file tree and opens its entry file. */
  async function openProject(name: string): Promise<void> {
    const tree = await window.scrctl.scripts.tree(name)
    resetEditor()
    activeProject.value = name
    trees.value = { [name]: tree }
    stage.value = 'editing'
    const refs: ScriptFileRef[] = []
    walk(tree, name, refs)
    const entry = projects.value.find((project) => project.name === name)?.entry
    const target =
      (entry ? refs.find((file) => file.path === entry) : undefined) ??
      refs.find((file) => file.path === 'project.json') ??
      refs[0]
    if (!target) return
    try {
      await openFile(name, target.path)
    } catch {
      // the entry file is a convenience, the project is open either way
    }
  }

  /** Back to the project list; asks first when files are unsaved. Resolves to false when the user stayed. */
  async function closeProject(): Promise<boolean> {
    const pending = tabs.value.filter(dirty)
    if (pending.length) {
      const leave = await useUiStore().confirm(
        t('studio.leaveTitle'),
        tn('studio.leaveMessage', pending.length, { project: activeProject.value ?? '' })
      )
      if (!leave) return false
    }
    resetEditor()
    await showProjects()
    return true
  }

  /** The workspace changed (here or in the settings): files of the old workspace must not be written into the new one. */
  async function onWorkspaceChanged(path: string | null): Promise<void> {
    if (path === workspace.value) return
    const wasEditing = stage.value === 'editing'
    workspace.value = path
    resetEditor()
    await showProjects()
    if (wasEditing) useUiStore().notify(t('studio.workspace.changed'), 'info')
  }

  let stopWorkspaceWatch: (() => void) | null = null

  /** Reads the workspace, subscribes to its changes and shows the project list. */
  function watchTestLogs(): void {
    if (stopTestLog) return
    stopTestLog = window.scrctl.scripts.onTestLog((event) => {
      testCapture?.push(`[${event.level}] ${event.text}`)
      log('debug', event.level === 'e' || event.level === 'w' ? 'WARNING' : 'INFO', event.text)
    })
  }

  async function init(): Promise<void> {
    stopWorkspaceWatch?.()
    watchTestLogs()
    stopWorkspaceWatch = window.scrctl.scripts.onWorkspaceChange((path) => void onWorkspaceChanged(path))
    try {
      workspace.value = await window.scrctl.scripts.workspace()
    } catch {
      workspace.value = null
    }
    await showProjects()
  }

  function dispose(): void {
    stopWorkspaceWatch?.()
    stopWorkspaceWatch = null
    stopTestLog?.()
    stopTestLog = null
    if (testing.value) void window.scrctl.scripts.stopTest()
  }

  /** Asks for a folder and makes it the workspace; resolves to false when the dialog was cancelled. */
  async function chooseWorkspace(): Promise<boolean> {
    const picked = await window.scrctl.scripts.pickWorkspace()
    if (!picked) return false
    await window.scrctl.scripts.setWorkspace(picked)
    // the change event also reaches this window, but do not depend on it
    await onWorkspaceChanged(await window.scrctl.scripts.workspace())
    return true
  }

  async function openFile(project: string, path: string): Promise<void> {
    activeProject.value = project
    const id = tabKey(project, path)
    if (tabs.value.some((tab) => tab.id === id)) {
      activeId.value = id
      return
    }
    const kind = isImagePath(path) ? 'image' : 'text'
    const content =
      kind === 'image'
        ? await window.scrctl.scripts.readImage(project, path)
        : await window.scrctl.scripts.read(project, path)
    tabs.value.push({ id, project, path, name: baseName(path), kind, content, saved: content })
    activeId.value = id
    problems.value = []
    cursor.value = { line: 1, col: 1 }
  }

  function activate(id: string): void {
    const tab = tabs.value.find((item) => item.id === id)
    if (!tab) return
    activeId.value = id
    activeProject.value = tab.project
    problems.value = []
  }

  function updateContent(text: string): void {
    const tab = activeTab.value
    if (!tab || tab.kind === 'image' || tab.content === text) return
    tab.content = text
  }

  function setCursor(pos: { line: number; col: number }): void {
    cursor.value = pos
  }

  function setSelection(value: ScriptSelection | null): void {
    selection.value = value
  }

  /** Replaces the text of a tab from outside the editor; the editor of the active tab follows. */
  function setTabContent(tab: ScriptTab, text: string): void {
    if (tab.kind === 'image') return
    tab.content = text
    if (tab.id === activeId.value) externalEdit.value = { id: tab.id, text, token: ++externalToken }
  }

  function reveal(pos: { line: number; col: number }): void {
    cursor.value = pos
    jump.value = { ...pos, token: ++jumpToken }
  }

  function setProblems(items: ScriptProblem[]): void {
    problems.value = items
  }

  async function save(tab: ScriptTab | null = activeTab.value): Promise<void> {
    if (!tab || tab.kind === 'image' || !dirty(tab)) return
    await window.scrctl.scripts.write(tab.project, tab.path, tab.content)
    tab.saved = tab.content
    log('output', 'SUCCESS', t('studio.log.saved', { path: `${tab.project}/${tab.path}` }))
  }

  async function saveAll(): Promise<void> {
    for (const tab of tabs.value) {
      if (dirty(tab)) await save(tab)
    }
  }

  async function closeTab(id: string): Promise<void> {
    const tab = tabs.value.find((item) => item.id === id)
    if (!tab) return
    if (dirty(tab)) {
      const keep = await useUiStore().confirm(t('studio.closeUnsavedTitle'), t('studio.closeUnsavedMessage', { name: tab.name }))
      if (!keep) return
    }
    const index = tabs.value.findIndex((item) => item.id === id)
    tabs.value.splice(index, 1)
    if (activeId.value === id) {
      activeId.value = (tabs.value[index] ?? tabs.value[index - 1])?.id ?? null
      problems.value = []
    }
  }

  async function createProject(name: string): Promise<void> {
    await window.scrctl.scripts.createProject(name)
    await load()
    activeProject.value = name
    log('output', 'SUCCESS', t('studio.log.projectCreated', { name }))
  }

  async function createFile(project: string, file: string): Promise<void> {
    const path = file.trim().replaceAll('\\', '/')
    await window.scrctl.scripts.createFile(project, path)
    await refreshTree(project)
    await openFile(project, path)
    log('output', 'SUCCESS', t('studio.log.created', { path: `${project}/${path}` }))
  }

  async function createFolder(project: string, folder: string): Promise<void> {
    const path = folder.trim().replaceAll('\\', '/')
    await window.scrctl.scripts.createFolder(project, path)
    await refreshTree(project)
    log('output', 'SUCCESS', t('studio.log.folderCreated', { path: `${project}/${path}` }))
  }

  function retargetTabs(project: string, from: string, to: string): void {
    const current = activeTab.value
    for (const tab of tabs.value) {
      if (tab.project !== project) continue
      if (tab.path !== from && !tab.path.startsWith(`${from}/`)) continue
      tab.path = tab.path === from ? to : to + tab.path.slice(from.length)
      tab.name = baseName(tab.path)
      tab.id = tabKey(project, tab.path)
    }
    activeId.value = current ? tabKey(current.project, current.path) : activeId.value
  }

  function dropTabs(project: string, path?: string): void {
    tabs.value = tabs.value.filter((tab) => {
      if (tab.project !== project) return true
      if (!path) return false
      return tab.path !== path && !tab.path.startsWith(`${path}/`)
    })
    if (activeId.value && !tabs.value.some((tab) => tab.id === activeId.value)) {
      activeId.value = tabs.value.at(-1)?.id ?? null
      problems.value = []
    }
  }

  async function renamePath(project: string, from: string, to: string): Promise<void> {
    const next = to.trim().replaceAll('\\', '/')
    const prev = from.trim().replaceAll('\\', '/')
    await window.scrctl.scripts.rename(project, prev, next)
    retargetTabs(project, prev, next)
    await refreshTree(project)
    log('output', 'SUCCESS', t('studio.log.renamed', { from: prev, to: next }))
  }

  /** Drag and drop within the tree: what is being dragged, and the folder it is hovering ('' = project root). */
  const dragSource = ref<{ project: string; path: string } | null>(null)
  const dropTarget = ref<string | null>(null)

  function parentOf(path: string): string {
    return path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : ''
  }

  /** A drop is allowed inside the same project, into another folder, and never into the dragged folder itself. */
  function canDrop(project: string, folder: string): boolean {
    const source = dragSource.value
    if (!source || source.project !== project) return false
    if (parentOf(source.path) === folder) return false
    return folder !== source.path && !folder.startsWith(`${source.path}/`)
  }

  function endDrag(): void {
    dragSource.value = null
    dropTarget.value = null
  }

  async function dropInto(project: string, folder: string): Promise<void> {
    const source = dragSource.value
    const allowed = canDrop(project, folder)
    endDrag()
    if (!source || !allowed) return
    const name = baseName(source.path)
    await renamePath(project, source.path, folder ? `${folder}/${name}` : name)
  }

  async function removePath(project: string, path: string): Promise<void> {
    await window.scrctl.scripts.remove(project, path)
    dropTabs(project, path)
    await refreshTree(project)
    log('output', 'SUCCESS', t('studio.log.deleted', { path: `${project}/${path}` }))
  }

  async function deleteProject(name: string): Promise<void> {
    await window.scrctl.scripts.deleteProject(name)
    dropTabs(name)
    await load()
    log('output', 'SUCCESS', t('studio.log.projectDeleted', { name }))
  }

  /** Copies and exports read from disk, so unsaved edits are saved first, after asking. */
  async function saveProjectFirst(project: string, action: 'copy' | 'export'): Promise<boolean> {
    const pending = tabs.value.filter((tab) => tab.project === project && dirty(tab))
    if (!pending.length) return true
    const ok = await useUiStore().confirm(
      t('studio.saveFirstTitle'),
      tn('studio.saveFirstMessage', pending.length, { project, action: t(`studio.saveFirstAction.${action}`) })
    )
    if (!ok) return false
    for (const tab of pending) await save(tab)
    return true
  }

  async function renameProject(from: string, to: string): Promise<void> {
    const next = to.trim()
    if (!next || next === from) return
    await window.scrctl.scripts.renameProject(from, next)
    const current = activeTab.value
    for (const tab of tabs.value) {
      if (tab.project !== from) continue
      tab.project = next
      tab.id = tabKey(next, tab.path)
    }
    if (current) activeId.value = tabKey(current.project, current.path)
    if (activeProject.value === from) activeProject.value = next
    await load()
    log('output', 'SUCCESS', t('studio.log.projectRenamed', { from, to: next }))
  }

  /** Resolves to the new name, or null when the user backed out. */
  async function duplicateProject(name: string): Promise<string | null> {
    if (!(await saveProjectFirst(name, 'copy'))) return null
    const copy = await window.scrctl.scripts.duplicateProject(name)
    await load()
    activeProject.value = copy
    log('output', 'SUCCESS', t('studio.log.projectCopied', { from: name, to: copy }))
    return copy
  }

  /** Resolves to null when the dialog was cancelled. */
  async function importProject(): Promise<ScriptImportResult | null> {
    const result = await window.scrctl.scripts.importProject()
    if (!result) return null
    await load()
    activeProject.value = result.name
    log('output', 'SUCCESS', tn('studio.log.projectImported', result.imported, { name: result.name, skipped: result.skipped }))
    return result
  }

  async function importFiles(project: string): Promise<ScriptImportResult | null> {
    const result = await window.scrctl.scripts.importFiles(project)
    if (!result) return null
    await refreshTree(project)
    log('output', 'SUCCESS', tn('studio.log.filesImported', result.imported, { project, skipped: result.skipped }))
    return result
  }

  async function exportProject(name: string): Promise<string | null> {
    if (!(await saveProjectFirst(name, 'export'))) return null
    const path = await window.scrctl.scripts.exportProject(name)
    if (path) log('output', 'SUCCESS', t('studio.log.projectExported', { name, path }))
    return path
  }

  /**
   * The script to send. Prefer project.json's entry so opening a CommonJS library file
   * (src/lib/*.js with exports/module.exports) does not run it as a bare entry.
   * Fall back to the open .js tab when the project has no entry.
   */
  function testEntry(): { project: string; entry: string } | null {
    const project = activeProject.value
    if (!project) return null
    const configured = projects.value.find((item) => item.name === project)?.entry
    if (configured && configured.endsWith('.js')) return { project, entry: configured }
    const tab = activeTab.value
    if (tab && tab.project === project && tab.path.endsWith('.js')) return { project, entry: tab.path }
    return null
  }

  /** Saves the project, then runs its script on `serial`. Engine output lands in the debug console. */
  async function runTest(serial: string, deviceLabel: string, only?: { project: string; entry: string }): Promise<TestOutcome | null> {
    showBottom.value = true
    bottomMaximized.value = false
    consoleTab.value = 'debug'
    const target = only ?? testEntry()
    if (!target) {
      log('debug', 'WARNING', t('studio.log.noEntry'))
      return null
    }
    watchTestLogs()
    for (const tab of tabs.value) {
      if (tab.project === target.project && dirty(tab)) await save(tab)
    }
    log('debug', 'INFO', t('studio.log.testDispatch', { device: deviceLabel, file: `${target.project}/${target.entry}` }))
    testing.value = true
    const lines: string[] = []
    testCapture = lines
    try {
      const outcome = await window.scrctl.scripts.runTest({ ...target, serial })
      log('debug', outcome.ok ? 'SUCCESS' : 'WARNING', t(outcome.ok ? 'studio.log.testDone' : 'studio.log.testFailed', { result: outcome.result }))
      return { ...outcome, lines }
    } catch (error) {
      const message = scriptError(error)
      log('debug', 'WARNING', message)
      return { ok: false, result: message, lines }
    } finally {
      testing.value = false
      testCapture = null
    }
  }

  function stopTest(): void {
    void window.scrctl.scripts.stopTest()
  }

  function showProblems(): void {
    showBottom.value = true
    consoleTab.value = 'problems'
  }

  function restoreLeftFromGraphic(): void {
    if (leftBeforeGraphic == null) return
    layout.value.left = leftBeforeGraphic
    leftBeforeGraphic = null
  }

  /** Opens an activity panel; the graphic helper widens the left pane when it is too narrow. */
  function setActivity(id: StudioActivity): void {
    if (activity.value === id && showLeft.value) {
      if (id === 'graphic') restoreLeftFromGraphic()
      showLeft.value = false
      return
    }
    if (activity.value === 'graphic' && id !== 'graphic') restoreLeftFromGraphic()
    activity.value = id
    showLeft.value = true
    if (id === 'graphic' && layout.value.left < GRAPHIC_LEFT_MIN) {
      leftBeforeGraphic = layout.value.left
      layout.value.left = GRAPHIC_LEFT_MIN
    }
  }

  return {
    projects,
    trees,
    workspace,
    stage,
    loadError,
    tabs,
    activeId,
    activeProject,
    activeTab,
    logs,
    output,
    problems,
    cursor,
    selection,
    externalEdit,
    jump,
    showLeft,
    showBottom,
    showRight,
    bottomMaximized,
    layout,
    resetLayout,
    consoleTab,
    activity,
    setActivity,
    deviceSerial,
    testing,
    searchQuery,
    files,
    errorCount,
    warningCount,
    dirty,
    hasUnsaved,
    log,
    clearLogs,
    load,
    showProjects,
    openProject,
    closeProject,
    init,
    dispose,
    chooseWorkspace,
    openFile,
    activate,
    updateContent,
    setCursor,
    setSelection,
    setTabContent,
    reveal,
    setProblems,
    save,
    saveAll,
    closeTab,
    createProject,
    createFile,
    createFolder,
    renamePath,
    dragSource,
    dropTarget,
    parentOf,
    canDrop,
    endDrag,
    dropInto,
    removePath,
    deleteProject,
    renameProject,
    duplicateProject,
    importProject,
    importFiles,
    exportProject,
    runTest,
    stopTest,
    showProblems
  }
})
