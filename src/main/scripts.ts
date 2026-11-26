import { lstat, mkdir, readdir, readFile, realpath, rename, rm, stat, writeFile } from 'node:fs/promises'
import { dirname, extname, join, resolve, sep } from 'node:path'
import type { ScriptNode, ScriptProject } from '../shared/types'

/** Text files the editor is allowed to create and save. */
export const SCRIPT_EXTENSIONS = new Set(['.js', '.json', '.yaml', '.yml', '.txt'])
export const MAX_SCRIPT_BYTES = 512 * 1024
const MAX_DEPTH = 8
const MARKER = '.initialized'
const NAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,80}$/

const SAMPLE_PROJECT = 'SCR-DOUYIN-082'

const SAMPLE_FILES: Record<string, string> = {
  'package.json': `{
  "name": "scr-douyin-082",
  "private": true,
  "main": "src/main_flow.js"
}
`,
  'project.json': `{
  "id": "SCR-DOUYIN-082",
  "entry": "src/main_flow.js",
  "description": "示例工程"
}
`,
  'src/main_flow.js': `const { bezierSwipe, sleep, random } = require('./bezier_swipe');
const { checkCooldown } = require('./anti_ban_utils');

/**
 * 示例主流程:滑动、停留,再按屏幕上的文字决定是否点击。
 * @param {Object} device - 设备控制实例
 * @param {Object} config - 策略参数
 */
async function runDouyinNurtureFlow(device, config) {
  for (let step = 0; step < config.maxVideosPerRound; step++) {
    if (await checkCooldown(device.serial)) {
      await sleep(random(18000, 32500));
    }
    // 模拟上滑切换
    await bezierSwipe(device, { startY: 1680, endY: 420, duration: 420 });
    const ocrResult = await device.findText(['怎么买', '求链接', '多少钱']);
    if (ocrResult) {
      await device.tap(980, 1320);
    }
  }
}

module.exports = { runDouyinNurtureFlow };
`,
  'src/bezier_swipe.js': `function random(min, max) {
  return min + Math.floor(Math.random() * (max - min + 1));
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** 用一段滑动近似贝塞尔轨迹。引擎接入前这里只是示例。 */
async function bezierSwipe(device, { startY, endY, duration }) {
  const x = 540 + random(-24, 24);
  await device.swipe(x, startY, x + random(-20, 20), endY, duration);
}

module.exports = { bezierSwipe, sleep, random };
`,
  'src/anti_ban_utils.js': `/** 示例:按序列号做一个很粗的冷却判断。 */
async function checkCooldown(serial) {
  return serial.length % 2 === 0;
}

module.exports = { checkCooldown };
`,
  'configs/strategy_params.json': `{
  "maxVideosPerRound": 20,
  "staySeconds": [8, 22]
}
`,
  'configs/proxy_rules.yaml': `enabled: false
rules: []
`
}

export class ScriptLibrary {
  private readonly root: string

  constructor(root: string) {
    this.root = root
  }

  /** Writes the sample project the first time the library directory is used. */
  async ensureSamples(): Promise<void> {
    await mkdir(this.root, { recursive: true })
    const marker = join(this.root, MARKER)
    try {
      await stat(marker)
      return
    } catch (error) {
      if (!isNotFound(error)) throw error
    }
    for (const [file, content] of Object.entries(SAMPLE_FILES)) {
      const target = this.resolveFile(SAMPLE_PROJECT, file)
      await mkdir(dirname(target), { recursive: true })
      await writeFile(target, content, 'utf8')
    }
    await writeFile(marker, '', 'utf8')
  }

  async listProjects(): Promise<ScriptProject[]> {
    await this.ensureSamples()
    const entries = await readdir(this.root, { withFileTypes: true })
    return entries
      .filter((entry) => entry.isDirectory() && !entry.name.startsWith('.'))
      .map((entry) => ({ name: entry.name }))
      .sort((a, b) => a.name.localeCompare(b.name))
  }

  async readTree(project: string): Promise<ScriptNode[]> {
    const dir = this.resolveProject(project)
    await this.assertContained(dir)
    return this.readDir(dir, '', 0)
  }

  async readFile(project: string, file: string): Promise<string> {
    const target = this.resolveFile(project, file)
    await this.assertContained(target)
    const info = await stat(target)
    if (!info.isFile()) throw new Error('不是文件')
    if (info.size > MAX_SCRIPT_BYTES) throw new Error('文件过大')
    return readFile(target, 'utf8')
  }

  async writeFile(project: string, file: string, content: string): Promise<void> {
    assertSize(content)
    const target = this.resolveFile(project, file)
    await this.assertContained(target)
    const info = await stat(target)
    if (!info.isFile()) throw new Error('不是文件')
    await writeFile(target, content, 'utf8')
  }

  async createFile(project: string, file: string): Promise<void> {
    const target = this.resolveFile(project, file)
    await this.assertContained(dirname(target))
    await mkdir(dirname(target), { recursive: true })
    try {
      await writeFile(target, '', { encoding: 'utf8', flag: 'wx' })
    } catch (error) {
      if (isAlreadyExists(error)) throw new Error('文件已存在')
      throw error
    }
  }

  async createFolder(project: string, folder: string): Promise<void> {
    const target = this.resolveInside(project, folder, false)
    await this.assertContained(dirname(target))
    try {
      await mkdir(target, { recursive: false })
    } catch (error) {
      if (isAlreadyExists(error)) throw new Error('文件夹已存在')
      if (isNotFound(error)) throw new Error('上级文件夹不存在')
      throw error
    }
  }

  async createProject(name: string): Promise<void> {
    const dir = this.resolveProject(name)
    await mkdir(this.root, { recursive: true })
    try {
      await mkdir(dir, { recursive: false })
    } catch (error) {
      if (isAlreadyExists(error)) throw new Error('工程已存在')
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
    if (toPath === fromPath || toPath.startsWith(`${fromPath}/`)) throw new Error('不能移动到自身内部')
    const source = this.resolveInside(project, from, false)
    await this.assertContained(source)
    const info = await stat(source)
    const target = this.resolveInside(project, to, info.isFile())
    await this.assertContained(dirname(target))
    if (target === source) return
    try {
      await stat(target)
      throw new Error('目标已存在')
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    }
    await rename(source, target)
  }

  async remove(project: string, targetPath: string): Promise<void> {
    const target = this.resolveInside(project, targetPath, false)
    const projectDir = this.resolveProject(project)
    if (target === projectDir) throw new Error('不能删除工程根目录')
    await this.assertContained(target)
    await rm(target, { recursive: true })
  }

  async deleteProject(name: string): Promise<void> {
    const dir = this.resolveProject(name)
    await this.assertContained(dir)
    const info = await stat(dir)
    if (!info.isDirectory()) throw new Error('不是工程')
    await rm(dir, { recursive: true })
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
      } else if (entry.isFile() && SCRIPT_EXTENSIONS.has(extname(entry.name).toLowerCase())) {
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
    return this.contained(resolve(this.root, name))
  }

  private resolveFile(project: string, file: string): string {
    return this.resolveInside(project, file, true)
  }

  private resolveInside(project: string, rel: string, requireExtension: boolean): string {
    const parts = splitRelative(rel)
    if (requireExtension) assertFileName(parts[parts.length - 1] ?? '')
    return this.contained(resolve(this.resolveProject(project), ...parts))
  }

  private contained(target: string): string {
    const root = resolve(this.root)
    if (target !== root && !target.startsWith(root + sep)) throw new Error('路径越界')
    return target
  }

  /** The nearest existing ancestor must stay inside the library after resolving symlinks. */
  private async assertContained(target: string): Promise<void> {
    const rootReal = await realpath(this.root)
    let current = target
    while (true) {
      try {
        const info = await lstat(current)
        if (info.isSymbolicLink()) throw new Error('不允许符号链接')
        const real = await realpath(current)
        if (real !== rootReal && !real.startsWith(rootReal + sep)) throw new Error('路径越界')
        return
      } catch (error) {
        if (!isNotFound(error)) throw error
        const parent = dirname(current)
        if (parent === current) throw new Error('路径越界')
        current = parent
      }
    }
  }
}

export function createScriptLibrary(root: string): ScriptLibrary {
  return new ScriptLibrary(root)
}

function splitRelative(input: string): string[] {
  const trimmed = input.trim().replaceAll('\\', '/')
  if (!trimmed || trimmed.startsWith('/')) throw new Error('路径无效')
  const parts = trimmed.split('/')
  if (parts.some((part) => part.length === 0) || parts.length > MAX_DEPTH) throw new Error('路径无效')
  for (const part of parts) assertName(part)
  return parts
}

function assertName(name: string): void {
  if (!NAME_PATTERN.test(name)) throw new Error(`名称无效: ${name}`)
}

function assertFileName(name: string): void {
  assertName(name)
  if (!SCRIPT_EXTENSIONS.has(extname(name).toLowerCase())) throw new Error('只支持 js、json、yaml、txt 文件')
}

function assertSize(content: string): void {
  if (Buffer.byteLength(content) > MAX_SCRIPT_BYTES) throw new Error('文件过大')
}

function isNotFound(error: unknown): boolean {
  return (error as NodeJS.ErrnoException).code === 'ENOENT'
}

function isAlreadyExists(error: unknown): boolean {
  return (error as NodeJS.ErrnoException).code === 'EEXIST'
}
