import { constants } from 'node:fs'
import { copyFile, lstat, mkdir, readdir, readFile, realpath, rename, rm, stat, writeFile } from 'node:fs/promises'
import { basename, dirname, extname, join, resolve, sep } from 'node:path'
import type { ArgsSpec } from '../shared/argsForm.ts'
import { tr } from '../shared/i18n.ts'
import type { ScriptImportResult, ScriptNode, ScriptProject } from '../shared/types'

/** Text files the editor is allowed to create and save. */
export const SCRIPT_EXTENSIONS = new Set(['.js', '.json', '.yaml', '.yml', '.txt'])
/** Image templates the studio can list, open as preview, and keep on import/export. */
export const IMAGE_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp'])
export const MAX_SCRIPT_BYTES = 512 * 1024
export const MAX_IMPORT_FILES = 500
const MAX_DEPTH = 8
const IGNORED_DIRS = new Set(['node_modules'])
const NAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,80}$/

const IMAGE_MIME: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.bmp': 'image/bmp'
}

export function isImagePath(path: string): boolean {
  return IMAGE_EXTENSIONS.has(extname(path).toLowerCase())
}

export function isScriptPath(path: string): boolean {
  return SCRIPT_EXTENSIONS.has(extname(path).toLowerCase())
}

function isOpenablePath(path: string): boolean {
  return isScriptPath(path) || isImagePath(path)
}

export class ScriptLibrary {
  private root: string | null

  constructor(root: string | null = null) {
    this.root = root
  }

  /** The workspace directory, or null while none has been chosen. */
  getRoot(): string | null {
    return this.root
  }

  setRoot(root: string | null): void {
    this.root = root
  }

  /** Every operation needs a workspace; without one the user is asked to pick it. */
  private requireRoot(): string {
    if (!this.root) throw new Error(tr('script.noWorkspace'))
    return this.root
  }

  /** The projects of the workspace: first-level folders that hold a `project.json`. */
  async listProjects(): Promise<ScriptProject[]> {
    const root = this.requireRoot()
    let entries
    try {
      entries = await readdir(root, { withFileTypes: true })
    } catch (error) {
      if (isNotFound(error)) throw new Error(tr('script.workspaceMissing'))
      throw error
    }
    const projects: ScriptProject[] = []
    for (const entry of entries) {
      if (!entry.isDirectory() || entry.name.startsWith('.') || !NAME_PATTERN.test(entry.name)) continue
      const meta = await readProjectMeta(join(root, entry.name))
      if (meta) projects.push({ name: entry.name, ...meta })
    }
    return projects.sort((a, b) => a.name.localeCompare(b.name))
  }

  /**
   * The `args` defaults and the `argsSchema` of a project's `project.json`, for the task form.
   * A missing, oversized or broken file gives an empty spec: the task can still be written as JSON.
   */
  async readArgsSpec(project: string): Promise<ArgsSpec> {
    const dir = this.resolveProject(project)
    await this.assertContained(dir)
    const file = join(dir, 'project.json')
    try {
      await this.assertContained(file)
      const info = await stat(file)
      if (!info.isFile() || info.size > MAX_SCRIPT_BYTES) return { defaults: {}, schema: {} }
      const data = JSON.parse(await readFile(file, 'utf8')) as Record<string, unknown>
      return { defaults: plainObject(data.args), schema: plainObject(data.argsSchema) }
    } catch {
      // not found, a symlink, not JSON: no form
      return { defaults: {}, schema: {} }
    }
  }

  async readTree(project: string): Promise<ScriptNode[]> {
    const dir = this.resolveProject(project)
    await this.assertContained(dir)
    return this.readDir(dir, '', 0)
  }

  async readFile(project: string, file: string): Promise<string> {
    const target = this.resolveFile(project, file, 'script')
    await this.assertContained(target)
    const info = await stat(target)
    if (!info.isFile()) throw new Error(tr('script.notFile'))
    if (info.size > MAX_SCRIPT_BYTES) throw new Error(tr('script.tooLarge'))
    return readFile(target, 'utf8')
  }

  /**
   * Reads an image as a `data:` URL for the studio preview. Text scripts stay on `readFile`.
   */
  async readImage(project: string, file: string): Promise<string> {
    const target = this.resolveFile(project, file, 'image')
    await this.assertContained(target)
    const info = await stat(target)
    if (!info.isFile()) throw new Error(tr('script.notFile'))
    if (info.size > MAX_SCRIPT_BYTES) throw new Error(tr('script.tooLarge'))
    const mime = IMAGE_MIME[extname(target).toLowerCase()] ?? 'application/octet-stream'
    const bytes = await readFile(target)
    return `data:${mime};base64,${bytes.toString('base64')}`
  }

  async writeFile(project: string, file: string, content: string): Promise<void> {
    assertSize(content)
    const target = this.resolveFile(project, file, 'script')
    await this.assertContained(target)
    const info = await stat(target)
    if (!info.isFile()) throw new Error(tr('script.notFile'))
    await writeFile(target, content, 'utf8')
  }

  async createFile(project: string, file: string): Promise<void> {
    const target = this.resolveFile(project, file, 'script')
    await this.assertContained(dirname(target))
    await mkdir(dirname(target), { recursive: true })
    try {
      await writeFile(target, '', { encoding: 'utf8', flag: 'wx' })
    } catch (error) {
      if (isAlreadyExists(error)) throw new Error(tr('script.fileExists'))
      throw error
    }
  }

  async createFolder(project: string, folder: string): Promise<void> {
    const target = this.resolveInside(project, folder, false)
    await this.assertContained(dirname(target))
    try {
      await mkdir(target, { recursive: false })
    } catch (error) {
      if (isAlreadyExists(error)) throw new Error(tr('script.folderExists'))
      if (isNotFound(error)) throw new Error(tr('script.parentMissing'))
      throw error
    }
  }

  async createProject(name: string): Promise<void> {
    const dir = this.resolveProject(name)
    await mkdir(this.requireRoot(), { recursive: true })
    try {
      await mkdir(dir, { recursive: false })
    } catch (error) {
      if (isAlreadyExists(error)) throw new Error(tr('script.projectExists'))
      throw error
    }
    const projectFile = join(dir, 'project.json')
    await writeFile(
      projectFile,
      `${JSON.stringify({ id: name, entry: 'src/main.js', description: '' }, null, 2)}\n`,
      'utf8'
    )
  }

  async rename(project: string, from: string, to: string): Promise<void> {
    const fromPath = from.trim().replaceAll('\\', '/')
    const toPath = to.trim().replaceAll('\\', '/')
    if (toPath === fromPath || toPath.startsWith(`${fromPath}/`)) throw new Error(tr('script.moveIntoSelf'))
    const source = this.resolveInside(project, from, false)
    await this.assertContained(source)
    const info = await stat(source)
    const target = this.resolveInside(project, to, info.isFile() ? 'any' : false)
    await this.assertContained(dirname(target))
    if (target === source) return
    try {
      await stat(target)
      throw new Error(tr('script.targetExists'))
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    }
    await rename(source, target)
  }

  async remove(project: string, targetPath: string): Promise<void> {
    const target = this.resolveInside(project, targetPath, false)
    const projectDir = this.resolveProject(project)
    if (target === projectDir) throw new Error(tr('script.cantDeleteRoot'))
    await this.assertContained(target)
    await rm(target, { recursive: true })
  }

  async deleteProject(name: string): Promise<void> {
    const dir = this.resolveProject(name)
    await this.assertContained(dir)
    const info = await stat(dir)
    if (!info.isDirectory()) throw new Error(tr('script.notProject'))
    await rm(dir, { recursive: true })
  }

  async renameProject(from: string, to: string): Promise<void> {
    const source = this.resolveProject(from)
    const target = this.resolveProject(to)
    await this.assertContained(source)
    const info = await stat(source)
    if (!info.isDirectory()) throw new Error(tr('script.notProject'))
    if (source === target) return
    // on case-insensitive volumes "abc" → "ABC" points at the same directory
    if (from.toLowerCase() !== to.toLowerCase() && (await exists(target))) throw new Error(tr('script.projectExists'))
    await rename(source, target)
    await this.retargetProjectId(target, from, to)
  }

  /** Copies a project to `<name>-copy`, returning the new name. */
  async duplicateProject(name: string): Promise<string> {
    const source = this.resolveProject(name)
    await this.assertContained(source)
    const info = await stat(source)
    if (!info.isDirectory()) throw new Error(tr('script.notProject'))
    const next = await this.freeName(this.requireRoot(), `${name.slice(0, 70)}-copy`)
    const target = this.resolveProject(next)
    await this.copyInto(source, target)
    await this.retargetProjectId(target, name, next)
    return next
  }

  /**
   * Imports a folder from disk as a new project. Script and image files the studio can open are copied;
   * hidden entries, symlinks, oversized files and `node_modules` are left behind.
   */
  async importProject(sourceDir: string): Promise<ScriptImportResult> {
    const source = await realpath(resolve(sourceDir))
    const info = await stat(source)
    if (!info.isDirectory()) throw new Error(tr('script.pickFolder'))
    await this.assertOutsideLibrary(source, tr('script.importInsideLibrary'))

    const name = await this.freeName(this.requireRoot(), sanitizeProjectName(basename(source)))
    const target = this.resolveProject(name)
    let result: { copied: number; skipped: number }
    try {
      result = await this.copyInto(source, target)
      if (result.copied === 0) throw new Error(tr('script.noScriptsToImport'))
    } catch (error) {
      await rm(target, { recursive: true, force: true })
      throw error
    }
    if (!(await exists(join(target, 'project.json')))) {
      await writeFile(
        join(target, 'project.json'),
        `${JSON.stringify({ id: name, entry: 'src/main.js', description: '' }, null, 2)}\n`,
        'utf8'
      )
    }
    return { name, imported: result.copied, skipped: result.skipped }
  }

  /** Copies loose script/image files into the root of an existing project; clashing names get a numeric suffix. */
  async importFiles(project: string, files: string[]): Promise<ScriptImportResult> {
    const dir = this.resolveProject(project)
    await this.assertContained(dir)
    const info = await stat(dir)
    if (!info.isDirectory()) throw new Error(tr('script.notProject'))
    let imported = 0
    let skipped = 0
    for (const file of files) {
      const name = basename(file)
      try {
        const fileInfo = await stat(file)
        if (!fileInfo.isFile() || fileInfo.size > MAX_SCRIPT_BYTES) throw new Error('skip')
        assertFileName(name, 'any')
        const finalName = await this.freeName(dir, name)
        await copyFile(file, join(dir, finalName), constants.COPYFILE_EXCL)
        imported++
      } catch {
        skipped++
      }
    }
    if (imported === 0) throw new Error(tr('script.noFilesToImport'))
    return { name: project, imported, skipped }
  }

  /** Writes a copy of the project into `<destDir>/<name>` and returns that path. */
  async exportProject(name: string, destDir: string): Promise<string> {
    const source = this.resolveProject(name)
    await this.assertContained(source)
    const dest = await realpath(resolve(destDir))
    const info = await stat(dest)
    if (!info.isDirectory()) throw new Error(tr('script.pickFolder'))
    await this.assertOutsideLibrary(dest, tr('script.exportOutsideLibrary'))
    const target = join(dest, await this.freeName(dest, name))
    await this.copyInto(source, target)
    return target
  }

  /** A directory the user points at must neither live inside the library nor contain it. */
  private async assertOutsideLibrary(real: string, message: string): Promise<void> {
    const root = this.requireRoot()
    await mkdir(root, { recursive: true })
    const rootReal = await realpath(root)
    const inside = real === rootReal || real.startsWith(rootReal + sep)
    const contains = rootReal.startsWith(real + sep)
    if (inside || contains) throw new Error(message)
  }

  /** `name`, or `name-2`, `name-3`… until nothing with that name exists in `parent`. */
  private async freeName(parent: string, name: string): Promise<string> {
    const ext = extname(name)
    const stem = ext ? name.slice(0, -ext.length) : name
    for (let n = 1; n < 1000; n++) {
      const candidate = n === 1 ? name : `${stem.slice(0, 70)}-${n}${ext}`
      if (!(await exists(join(parent, candidate)))) return candidate
    }
    throw new Error(tr('script.tooManyNames'))
  }

  private async copyInto(source: string, target: string): Promise<{ copied: number; skipped: number }> {
    const stats = { copied: 0, skipped: 0 }
    try {
      await this.copyTree(source, target, 0, stats)
    } catch (error) {
      await rm(target, { recursive: true, force: true })
      throw error
    }
    return stats
  }

  private async copyTree(
    source: string,
    target: string,
    depth: number,
    stats: { copied: number; skipped: number }
  ): Promise<void> {
    await mkdir(target, { recursive: true })
    for (const entry of await readdir(source, { withFileTypes: true })) {
      if (entry.name.startsWith('.')) continue
      if (entry.isDirectory() && IGNORED_DIRS.has(entry.name)) continue
      const from = join(source, entry.name)
      const to = join(target, entry.name)
      const valid = NAME_PATTERN.test(entry.name)
      if (entry.isDirectory()) {
        if (!valid || depth + 1 > MAX_DEPTH) stats.skipped++
        else await this.copyTree(from, to, depth + 1, stats)
        continue
      }
      const supported = entry.isFile() && valid && isOpenablePath(entry.name)
      if (!supported || stats.copied >= MAX_IMPORT_FILES || (await stat(from)).size > MAX_SCRIPT_BYTES) {
        stats.skipped++
        continue
      }
      await copyFile(from, to, constants.COPYFILE_EXCL)
      stats.copied++
    }
  }

  /** Keeps `project.json`'s id in step with the folder name; a missing or foreign file is left alone. */
  private async retargetProjectId(dir: string, from: string, to: string): Promise<void> {
    const file = join(dir, 'project.json')
    try {
      const data = JSON.parse(await readFile(file, 'utf8')) as Record<string, unknown>
      if (data.id !== from) return
      await writeFile(file, `${JSON.stringify({ ...data, id: to }, null, 2)}\n`, 'utf8')
    } catch {
      // no project.json, or not valid JSON: nothing to keep in sync
    }
  }

  private async readDir(dir: string, rel: string, depth: number): Promise<ScriptNode[]> {
    if (depth > MAX_DEPTH) return []
    const entries = await readdir(dir, { withFileTypes: true })
    const nodes: ScriptNode[] = []
    for (const entry of entries) {
      if (entry.name.startsWith('.') || entry.isSymbolicLink()) continue
      if (!NAME_PATTERN.test(entry.name)) continue
      const path = rel ? `${rel}/${entry.name}` : entry.name
      if (entry.isDirectory()) {
        nodes.push({
          name: entry.name,
          path,
          kind: 'folder',
          children: await this.readDir(join(dir, entry.name), path, depth + 1)
        })
      } else if (entry.isFile() && isOpenablePath(entry.name)) {
        nodes.push({ name: entry.name, path, kind: 'file' })
      }
    }
    return nodes.sort((a, b) => {
      if (a.kind !== b.kind) return a.kind === 'folder' ? -1 : 1
      return a.name.localeCompare(b.name)
    })
  }

  private resolveProject(name: string): string {
    assertName(name)
    return this.contained(resolve(this.requireRoot(), name))
  }

  private resolveFile(project: string, file: string, kind: 'script' | 'image' | 'any'): string {
    return this.resolveInside(project, file, kind)
  }

  private resolveInside(project: string, rel: string, fileKind: false | 'script' | 'image' | 'any'): string {
    const parts = splitRelative(rel)
    if (fileKind) assertFileName(parts[parts.length - 1] ?? '', fileKind)
    return this.contained(resolve(this.resolveProject(project), ...parts))
  }

  private contained(target: string): string {
    const root = resolve(this.requireRoot())
    if (target !== root && !target.startsWith(root + sep)) throw new Error(tr('script.outOfBounds'))
    return target
  }

  /** The nearest existing ancestor must stay inside the library after resolving symlinks. */
  private async assertContained(target: string): Promise<void> {
    const rootReal = await realpath(this.requireRoot())
    let current = target
    while (true) {
      try {
        const info = await lstat(current)
        if (info.isSymbolicLink()) throw new Error(tr('script.noSymlink'))
        const real = await realpath(current)
        if (real !== rootReal && !real.startsWith(rootReal + sep)) throw new Error(tr('script.outOfBounds'))
        return
      } catch (error) {
        if (!isNotFound(error)) throw error
        const parent = dirname(current)
        if (parent === current) throw new Error(tr('script.outOfBounds'))
        current = parent
      }
    }
  }
}

export function createScriptLibrary(root: string | null = null): ScriptLibrary {
  return new ScriptLibrary(root)
}

/** `project.json` of a project folder; null when the folder is no project. Unreadable content still counts. */
async function readProjectMeta(dir: string): Promise<{ description?: string; entry?: string } | null> {
  const file = join(dir, 'project.json')
  try {
    const info = await lstat(file)
    if (!info.isFile()) return null
    if (info.size > MAX_SCRIPT_BYTES) return {}
    const data = JSON.parse(await readFile(file, 'utf8')) as Record<string, unknown>
    const meta: { description?: string; entry?: string } = {}
    if (typeof data.description === 'string' && data.description) meta.description = data.description
    if (typeof data.entry === 'string' && data.entry) meta.entry = data.entry
    return meta
  } catch (error) {
    if (isNotFound(error)) return null
    return {}
  }
}

function plainObject(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {}
}

function splitRelative(input: string): string[] {
  const trimmed = input.trim().replaceAll('\\', '/')
  if (!trimmed || trimmed.startsWith('/')) throw new Error(tr('script.invalidPath'))
  const parts = trimmed.split('/')
  if (parts.some((part) => part.length === 0) || parts.length > MAX_DEPTH) throw new Error(tr('script.invalidPath'))
  for (const part of parts) assertName(part)
  return parts
}

function assertName(name: string): void {
  if (!NAME_PATTERN.test(name)) throw new Error(tr('script.invalidName', { name }))
}

function assertFileName(name: string, kind: 'script' | 'image' | 'any'): void {
  assertName(name)
  const ext = extname(name).toLowerCase()
  if (kind === 'script' && SCRIPT_EXTENSIONS.has(ext)) return
  if (kind === 'image' && IMAGE_EXTENSIONS.has(ext)) return
  if (kind === 'any' && (SCRIPT_EXTENSIONS.has(ext) || IMAGE_EXTENSIONS.has(ext))) return
  throw new Error(tr(kind === 'image' ? 'script.imageOnly' : 'script.extensionsOnly'))
}

function assertSize(content: string): void {
  if (Buffer.byteLength(content) > MAX_SCRIPT_BYTES) throw new Error(tr('script.tooLarge'))
}

async function exists(path: string): Promise<boolean> {
  try {
    await lstat(path)
    return true
  } catch (error) {
    if (isNotFound(error)) return false
    throw error
  }
}

/** Turns a folder name into something the library accepts as a project name. */
export function sanitizeProjectName(raw: string): string {
  const cleaned = raw
    .replace(/[^A-Za-z0-9._-]+/g, '-')
    .replace(/^[^A-Za-z0-9]+/, '')
    .slice(0, 70)
  return cleaned || 'imported'
}

function isNotFound(error: unknown): boolean {
  return (error as NodeJS.ErrnoException).code === 'ENOENT'
}

function isAlreadyExists(error: unknown): boolean {
  return (error as NodeJS.ErrnoException).code === 'EEXIST'
}
