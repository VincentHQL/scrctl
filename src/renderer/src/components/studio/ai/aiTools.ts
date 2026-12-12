import type { ScriptNode } from '@shared/types'
import { scriptError, type useScriptsStore } from '@/stores/scripts'
import apiMarkdown from '@/components/studio/ai/jsrunner-api.md?raw'
import { readApiDoc } from '@/components/studio/ai/apiDoc'
import {
  applyEdit,
  checkPath,
  checkProject,
  diffStats,
  MAX_FILE_BYTES,
  normalizePath,
  searchLines,
  sliceLines,
  truncateText
} from '@/components/studio/ai/editOps'

type ScriptsStore = ReturnType<typeof useScriptsStore>

/** A change the user has to look at before it happens. */
export type Proposal =
  | { kind: 'write'; project: string; path: string; before: string | null; after: string; added: number; removed: number }
  | { kind: 'rename'; project: string; from: string; to: string }
  | { kind: 'delete'; project: string; path: string; folder: boolean }

/** How to take back an accepted change. */
export type Undo =
  | { kind: 'restore'; project: string; path: string; before: string }
  | { kind: 'remove'; project: string; path: string }
  | { kind: 'rename'; project: string; from: string; to: string }

export interface DeviceInfoLite {
  serial: string
  label: string
  online: boolean
}

/** What the tools need from the app; the assistant store provides it. */
export interface ToolContext {
  scripts: ScriptsStore
  /** shows the proposal and resolves to the decision of the user */
  propose(proposal: Proposal): Promise<boolean>
  /** the device selected in the editor, if any */
  device(): DeviceInfoLite | null
  /** asks once per device whether the assistant may run scripts on it */
  confirmRun(device: DeviceInfoLite): Promise<boolean>
  /** a stop of the whole assistant was requested */
  cancelled(): boolean
}

export interface ToolOutcome {
  /** text for the model (JSON) */
  content: string
  ok: boolean
  /** a line for the user's tool card */
  detail?: string
  undo?: Undo
}

const MAX_LOG_LINES = 300
const MAX_LISTED = 500
const MAX_SEARCH_FILES = 200
const MAX_MATCHES = 100

function fail(message: string): ToolOutcome {
  return { ok: false, content: JSON.stringify({ error: message }), detail: message }
}

function done(value: unknown, detail?: string, undo?: Undo): ToolOutcome {
  return { ok: true, content: truncateText(JSON.stringify(value)), detail, undo }
}

function flatten(nodes: ScriptNode[], into: { path: string; folder: boolean }[] = []): { path: string; folder: boolean }[] {
  for (const node of nodes) {
    into.push({ path: node.path, folder: node.kind === 'folder' })
    if (node.children) flatten(node.children, into)
  }
  return into
}

/** Text of a file as the editor shows it: an open tab (maybe unsaved) wins over the disk. */
async function readBuffer(scripts: ScriptsStore, project: string, path: string): Promise<string> {
  const tab = scripts.tabs.find((item) => item.project === project && item.path === path)
  if (tab?.kind === 'image') throw new Error('image files are binary and cannot be read as text')
  return tab ? tab.content : window.scrctl.scripts.read(project, path)
}

async function entries(project: string): Promise<{ path: string; folder: boolean }[]> {
  return flatten(await window.scrctl.scripts.tree(project))
}

/** Writes `content` into the file: through the open tab when there is one, so the editor shows it. */
async function writeBuffer(scripts: ScriptsStore, project: string, path: string, content: string, exists: boolean): Promise<void> {
  if (!exists) await scripts.createFile(project, path)
  const tab = scripts.tabs.find((item) => item.project === project && item.path === path)
  if (tab) {
    scripts.setTabContent(tab, content)
    await scripts.save(tab)
  } else {
    await window.scrctl.scripts.write(project, path, content)
  }
  if (path === 'project.json') await scripts.load()
}

/** Takes back an accepted change. */
export async function undoChange(scripts: ScriptsStore, undo: Undo): Promise<void> {
  if (undo.kind === 'restore') {
    const exists = (await entries(undo.project)).some((entry) => entry.path === undo.path && !entry.folder)
    await writeBuffer(scripts, undo.project, undo.path, undo.before, exists)
  } else if (undo.kind === 'remove') {
    await scripts.removePath(undo.project, undo.path)
  } else {
    await scripts.renamePath(undo.project, undo.from, undo.to)
  }
}

function str(args: Record<string, unknown>, key: string): string | null {
  const value = args[key]
  return typeof value === 'string' ? value : null
}

function projectArg(args: Record<string, unknown>, scripts: ScriptsStore): { ok: true; value: string } | { ok: false; error: string } {
  const given = args.project === undefined ? scripts.activeProject : args.project
  return checkProject(given)
}

async function propose(
  ctx: ToolContext,
  project: string,
  path: string,
  before: string | null,
  after: string
): Promise<ToolOutcome> {
  if (new TextEncoder().encode(after).length > MAX_FILE_BYTES) return fail('the file would be larger than 512 KB')
  if (before === after) return done({ ok: true, changed: false, note: 'the file already has this content' }, 'no change')
  const stats = diffStats(before ?? '', after)
  const accepted = await ctx.propose({ kind: 'write', project, path, before, after, ...stats })
  if (!accepted) return { ok: false, content: JSON.stringify({ error: 'the user rejected this change' }), detail: 'rejected' }
  try {
    if (before !== null) {
      // the user may have typed while the diff was open
      const now = await readBuffer(ctx.scripts, project, path)
      if (now !== before) return fail('the file changed while the diff was open; read it again and redo the change')
    }
    await writeBuffer(ctx.scripts, project, path, after, before !== null)
  } catch (error) {
    return fail(scriptError(error))
  }
  return done(
    { ok: true, changed: true, added_lines: stats.added, removed_lines: stats.removed },
    `+${stats.added} -${stats.removed}`,
    before === null ? { kind: 'remove', project, path } : { kind: 'restore', project, path, before }
  )
}

/** Runs one tool call. Never throws: problems come back as an error result the model can react to. */
export async function executeTool(name: string, args: Record<string, unknown>, ctx: ToolContext): Promise<ToolOutcome> {
  const scripts = ctx.scripts
  try {
    switch (name) {
      case 'list_projects': {
        const projects = await window.scrctl.scripts.list()
        return done(projects, `${projects.length}`)
      }

      case 'list_files': {
        const project = projectArg(args, scripts)
        if (!project.ok) return fail(project.error)
        const list = await entries(project.value)
        const lines = list.slice(0, MAX_LISTED).map((entry) => (entry.folder ? `${entry.path}/` : entry.path))
        return done({ project: project.value, entries: lines, truncated: list.length > MAX_LISTED }, `${list.length}`)
      }

      case 'read_file': {
        const project = projectArg(args, scripts)
        if (!project.ok) return fail(project.error)
        const path = checkPath(args.path, false)
        if (!path.ok) return fail(path.error)
        const text = await readBuffer(scripts, project.value, path.value)
        const start = typeof args.start_line === 'number' ? args.start_line : undefined
        const end = typeof args.end_line === 'number' ? args.end_line : undefined
        const part = sliceLines(text, start, end)
        const unsaved = scripts.tabs.some((tab) => tab.project === project.value && tab.path === path.value && scripts.dirty(tab))
        return done(
          {
            path: path.value,
            total_lines: part.totalLines,
            start_line: part.startLine,
            end_line: part.endLine,
            unsaved_changes_included: unsaved,
            content: truncateText(part.text)
          },
          `${part.totalLines} lines`
        )
      }

      case 'search_in_files': {
        const project = projectArg(args, scripts)
        if (!project.ok) return fail(project.error)
        const query = str(args, 'query')
        if (!query) return fail('query is required')
        const files = (await entries(project.value)).filter((entry) => !entry.folder).slice(0, MAX_SEARCH_FILES)
        const matches: { path: string; line: number; text: string }[] = []
        for (const file of files) {
          let text: string
          try {
            text = await readBuffer(scripts, project.value, file.path)
          } catch {
            continue
          }
          const found = searchLines(text, query, { regex: args.regex === true, caseSensitive: args.case_sensitive === true })
          if (!found.ok) return fail(found.error)
          for (const hit of found.value) {
            matches.push({ path: file.path, ...hit })
            if (matches.length >= MAX_MATCHES) break
          }
          if (matches.length >= MAX_MATCHES) break
        }
        return done({ matches, truncated: matches.length >= MAX_MATCHES }, `${matches.length}`)
      }

      case 'get_editor_context': {
        const tab = scripts.activeTab
        const device = ctx.device()
        const selection = scripts.selection
        return done({
          project: scripts.activeProject,
          active_file: tab ? tab.path : null,
          cursor: tab ? scripts.cursor : null,
          selection: selection ? { start_line: selection.startLine, end_line: selection.endLine, text: truncateText(selection.text, 4000) } : null,
          problems: scripts.problems.slice(0, 30),
          open_files: scripts.tabs.map((item) => ({ project: item.project, path: item.path, unsaved: scripts.dirty(item) })),
          device: device ? { serial: device.serial, name: device.label, online: device.online } : null,
          projects: scripts.projects.map((item) => item.name)
        })
      }

      case 'read_api_doc': {
        const result = readApiDoc(apiMarkdown, str(args, 'section') ?? undefined)
        return result.ok ? { ok: true, content: truncateText(result.content), detail: str(args, 'section') ?? undefined } : fail(result.content)
      }

      case 'write_file': {
        const project = projectArg(args, scripts)
        if (!project.ok) return fail(project.error)
        const path = checkPath(args.path, true)
        if (!path.ok) return fail(path.error)
        const content = str(args, 'content')
        if (content === null) return fail('content is required')
        const list = await entries(project.value)
        const existing = list.find((entry) => entry.path === path.value)
        if (existing?.folder) return fail(`${path.value} is a folder`)
        const before = existing ? await readBuffer(scripts, project.value, path.value) : null
        return propose(ctx, project.value, path.value, before, content)
      }

      case 'edit_file': {
        const project = projectArg(args, scripts)
        if (!project.ok) return fail(project.error)
        const path = checkPath(args.path, true)
        if (!path.ok) return fail(path.error)
        const oldString = str(args, 'old_string')
        const newString = str(args, 'new_string')
        if (oldString === null || newString === null) return fail('old_string and new_string are required')
        const before = await readBuffer(scripts, project.value, path.value)
        const edit = applyEdit(before, oldString, newString, args.replace_all === true)
        if (!edit.ok) return fail(edit.error)
        return propose(ctx, project.value, path.value, before, edit.text)
      }

      case 'create_project': {
        const project = checkProject(args.name)
        if (!project.ok) return fail(project.error)
        await window.scrctl.scripts.createProject(project.value)
        await scripts.load()
        return done({ ok: true, project: project.value, entry: 'src/main.js' }, project.value)
      }

      case 'create_folder': {
        const project = projectArg(args, scripts)
        if (!project.ok) return fail(project.error)
        const path = checkPath(args.path, false)
        if (!path.ok) return fail(path.error)
        await scripts.createFolder(project.value, path.value)
        return done({ ok: true }, path.value, { kind: 'remove', project: project.value, path: path.value })
      }

      case 'rename_path': {
        const project = projectArg(args, scripts)
        if (!project.ok) return fail(project.error)
        const from = checkPath(args.from, false)
        const to = checkPath(args.to, false)
        if (!from.ok) return fail(from.error)
        if (!to.ok) return fail(to.error)
        const list = await entries(project.value)
        const source = list.find((entry) => entry.path === from.value)
        if (!source) return fail(`${from.value} does not exist`)
        if (!source.folder && !checkPath(to.value, true).ok) return fail('the new name needs an allowed extension (.js, .json, .yaml, .yml, .txt)')
        if (list.some((entry) => entry.path === to.value)) return fail(`${to.value} already exists`)
        if (!(await ctx.propose({ kind: 'rename', project: project.value, from: from.value, to: to.value }))) {
          return { ok: false, content: JSON.stringify({ error: 'the user rejected this change' }), detail: 'rejected' }
        }
        await scripts.renamePath(project.value, from.value, to.value)
        return done({ ok: true }, `${from.value} -> ${to.value}`, { kind: 'rename', project: project.value, from: to.value, to: from.value })
      }

      case 'delete_path': {
        const project = projectArg(args, scripts)
        if (!project.ok) return fail(project.error)
        const path = checkPath(args.path, false)
        if (!path.ok) return fail(path.error)
        const target = (await entries(project.value)).find((entry) => entry.path === path.value)
        if (!target) return fail(`${path.value} does not exist`)
        if (path.value === 'project.json') return fail('project.json cannot be deleted')
        let before: string | null = null
        if (!target.folder) {
          try {
            before = await readBuffer(scripts, project.value, path.value)
          } catch {
            before = null
          }
        }
        if (!(await ctx.propose({ kind: 'delete', project: project.value, path: path.value, folder: target.folder }))) {
          return { ok: false, content: JSON.stringify({ error: 'the user rejected this change' }), detail: 'rejected' }
        }
        await scripts.removePath(project.value, path.value)
        return done({ ok: true }, path.value, before === null ? undefined : { kind: 'restore', project: project.value, path: path.value, before })
      }

      case 'run_script': {
        if (scripts.testing) return fail('a script is already running; wait for it or call stop_script')
        const device = ctx.device()
        if (!device) return fail('no device is selected in the editor; ask the user to pick one at the top right')
        if (!device.online) return fail(`device ${device.label} is not online`)
        const project = projectArg(args, scripts)
        if (!project.ok) return fail(project.error)
        let entry = str(args, 'entry')
        if (!entry) {
          const tab = scripts.activeTab
          entry =
            tab && tab.project === project.value && tab.path.endsWith('.js')
              ? tab.path
              : (scripts.projects.find((item) => item.name === project.value)?.entry ?? null)
        }
        if (!entry) return fail('there is no script to run: pass entry, or set entry in project.json')
        const path = checkPath(normalizePath(entry), true)
        if (!path.ok) return fail(path.error)
        if (!path.value.endsWith('.js')) return fail('entry must be a .js file')
        if (!(await ctx.confirmRun(device))) return fail('the user did not allow running scripts on this device')
        if (ctx.cancelled()) return fail('cancelled')
        const outcome = await scripts.runTest(device.serial, device.label, { project: project.value, entry: path.value })
        if (!outcome) return fail('nothing to run')
        const dropped = Math.max(0, outcome.lines.length - MAX_LOG_LINES)
        const lines = dropped ? outcome.lines.slice(-MAX_LOG_LINES) : outcome.lines
        return {
          ok: outcome.ok,
          content: truncateText(
            JSON.stringify({
              ok: outcome.ok,
              result: outcome.result,
              log: lines.join('\n'),
              ...(dropped ? { log_lines_dropped_from_start: dropped } : {})
            }),
            30_000
          ),
          detail: outcome.result
        }
      }

      case 'stop_script': {
        scripts.stopTest()
        return done({ ok: true })
      }

      default:
        return fail(`unknown tool ${name}`)
    }
  } catch (error) {
    return fail(scriptError(error))
  }
}
