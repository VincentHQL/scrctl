import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import type { ScriptNode, ScriptProject } from '@shared/types'
import { useUiStore } from '@/stores/ui'

export type LogLevel = 'INFO' | 'SUCCESS' | 'WARNING'
export type StudioActivity = 'explorer' | 'search' | 'docs'
export type ConsoleTab = 'problems' | 'output' | 'debug' | 'terminal'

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
  content: string
  saved: string
}

export interface ScriptProblem {
  line: number
  col: number
  severity: 'error' | 'warning' | 'info' | 'hint'
  message: string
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
  if (path.endsWith('.js')) return 'JavaScript'
  if (path.endsWith('.json')) return 'JSON'
  if (path.endsWith('.yaml') || path.endsWith('.yml')) return 'YAML'
  return '纯文本'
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
  const tabs = ref<ScriptTab[]>([])
  const activeId = ref<string | null>(null)
  const activeProject = ref<string | null>(null)
  const logs = ref<LogEntry[]>([])
  const output = ref<LogEntry[]>([])
  const problems = ref<ScriptProblem[]>([])
  const cursor = ref({ line: 1, col: 1 })
  const jump = ref<{ line: number; col: number; token: number } | null>(null)
  let jumpToken = 0
  const showLeft = ref(true)
  const showBottom = ref(true)
  const showRight = ref(true)
  const bottomMaximized = ref(false)
  const consoleTab = ref<ConsoleTab>('debug')
  const activity = ref<StudioActivity>('explorer')
  const deviceSerial = ref<string | null>(null)
  const searchQuery = ref('')
  let logSeq = 0

  const activeTab = computed(() => tabs.value.find((tab) => tab.id === activeId.value) ?? null)
  const errorCount = computed(() => problems.value.filter((item) => item.severity === 'error').length)
  const warningCount = computed(() => problems.value.filter((item) => item.severity === 'warning').length)
  const files = computed<ScriptFileRef[]>(() => {
    const list: ScriptFileRef[] = []
    for (const project of projects.value) walk(trees.value[project.name] ?? [], project.name, list)
    return list
  })

  function dirty(tab: ScriptTab): boolean {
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

  async function load(): Promise<void> {
    projects.value = await window.scrctl.scripts.list()
    if (!activeProject.value || !projects.value.some((project) => project.name === activeProject.value)) {
      activeProject.value = projects.value[0]?.name ?? null
    }
    const next: Record<string, ScriptNode[]> = {}
    for (const project of projects.value) next[project.name] = await window.scrctl.scripts.tree(project.name)
    trees.value = next
  }

  async function openFile(project: string, path: string): Promise<void> {
    activeProject.value = project
    const id = tabKey(project, path)
    if (tabs.value.some((tab) => tab.id === id)) {
      activeId.value = id
      return
    }
    const content = await window.scrctl.scripts.read(project, path)
    tabs.value.push({ id, project, path, name: baseName(path), content, saved: content })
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
    if (!tab || tab.content === text) return
    tab.content = text
  }

  function setCursor(pos: { line: number; col: number }): void {
    cursor.value = pos
  }

  function reveal(pos: { line: number; col: number }): void {
    cursor.value = pos
    jump.value = { ...pos, token: ++jumpToken }
  }

  function setProblems(items: ScriptProblem[]): void {
    problems.value = items
  }

  async function save(tab: ScriptTab | null = activeTab.value): Promise<void> {
    if (!tab || !dirty(tab)) return
    await window.scrctl.scripts.write(tab.project, tab.path, tab.content)
    tab.saved = tab.content
    log('output', 'SUCCESS', `已保存 ${tab.project}/${tab.path}`)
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
      const keep = await useUiStore().confirm('关闭未保存的文件', `${tab.name} 有未保存的修改,关闭后会丢失。`)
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
    log('output', 'SUCCESS', `已新建工程 ${name}`)
  }

  async function createFile(project: string, file: string): Promise<void> {
    const path = file.trim().replaceAll('\\', '/')
    await window.scrctl.scripts.createFile(project, path)
    await refreshTree(project)
    await openFile(project, path)
    log('output', 'SUCCESS', `已新建 ${project}/${path}`)
  }

  async function createFolder(project: string, folder: string): Promise<void> {
    const path = folder.trim().replaceAll('\\', '/')
    await window.scrctl.scripts.createFolder(project, path)
    await refreshTree(project)
    log('output', 'SUCCESS', `已新建文件夹 ${project}/${path}`)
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
    log('output', 'SUCCESS', `已重命名 ${prev} → ${next}`)
  }

  async function removePath(project: string, path: string): Promise<void> {
    await window.scrctl.scripts.remove(project, path)
    dropTabs(project, path)
    await refreshTree(project)
    log('output', 'SUCCESS', `已删除 ${project}/${path}`)
  }

  async function deleteProject(name: string): Promise<void> {
    await window.scrctl.scripts.deleteProject(name)
    dropTabs(name)
    await load()
    log('output', 'SUCCESS', `已删除工程 ${name}`)
  }

  function runTest(deviceLabel: string): void {
    showBottom.value = true
    bottomMaximized.value = false
    consoleTab.value = 'debug'
    const file = activeTab.value ? `${activeTab.value.project}/${activeTab.value.path}` : '未打开文件'
    log('debug', 'INFO', `正在下发测试任务到 ${deviceLabel},脚本 ${file}`)
    window.setTimeout(() => {
      log('debug', 'WARNING', '脚本引擎尚未接入,这次没有实际执行。')
    }, 400)
  }

  function showProblems(): void {
    showBottom.value = true
    consoleTab.value = 'problems'
  }

  return {
    projects,
    trees,
    tabs,
    activeId,
    activeProject,
    activeTab,
    logs,
    output,
    problems,
    cursor,
    jump,
    showLeft,
    showBottom,
    showRight,
    bottomMaximized,
    consoleTab,
    activity,
    deviceSerial,
    searchQuery,
    files,
    errorCount,
    warningCount,
    dirty,
    hasUnsaved,
    log,
    clearLogs,
    load,
    openFile,
    activate,
    updateContent,
    setCursor,
    reveal,
    setProblems,
    save,
    saveAll,
    closeTab,
    createProject,
    createFile,
    createFolder,
    renamePath,
    removePath,
    deleteProject,
    runTest,
    showProblems
  }
})
