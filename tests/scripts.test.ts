import assert from 'node:assert/strict'
import { mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { createScriptLibrary, MAX_SCRIPT_BYTES } from '../src/main/scripts.ts'

async function withLibrary(run: (root: string, lib: ReturnType<typeof createScriptLibrary>) => Promise<void>): Promise<void> {
  const root = await mkdtemp(join(tmpdir(), 'scrctl-scripts-'))
  try {
    await run(root, createScriptLibrary(root))
  } finally {
    await rm(root, { recursive: true, force: true })
  }
}

test('seeds the sample project once', async () => {
  await withLibrary(async (_root, lib) => {
    await lib.ensureSamples()
    const projects = await lib.listProjects()
    assert.deepEqual(projects.map((project) => project.name), ['SCR-DOUYIN-082'])
    const tree = await lib.readTree('SCR-DOUYIN-082')
    const src = tree.find((node) => node.name === 'src')
    assert.equal(src?.kind, 'folder')
    assert.ok(src?.children?.some((node) => node.name === 'main_flow.js'))
    const text = await lib.readFile('SCR-DOUYIN-082', 'src/main_flow.js')
    assert.match(text, /runDouyinNurtureFlow/)

    await lib.writeFile('SCR-DOUYIN-082', 'src/main_flow.js', 'changed\n')
    await lib.ensureSamples()
    assert.equal(await lib.readFile('SCR-DOUYIN-082', 'src/main_flow.js'), 'changed\n')
  })
})

test('creates, renames and removes files inside a project', async () => {
  await withLibrary(async (_root, lib) => {
    await lib.createProject('SCR-TEST-001')
    await lib.createFolder('SCR-TEST-001', 'src')
    await lib.createFile('SCR-TEST-001', 'src/helper.js')
    await lib.writeFile('SCR-TEST-001', 'src/helper.js', 'const n = 1\n')
    await lib.rename('SCR-TEST-001', 'src/helper.js', 'src/renamed.js')
    assert.equal(await lib.readFile('SCR-TEST-001', 'src/renamed.js'), 'const n = 1\n')
    await lib.remove('SCR-TEST-001', 'src/renamed.js')
    await assert.rejects(() => lib.readFile('SCR-TEST-001', 'src/renamed.js'))
    await lib.deleteProject('SCR-TEST-001')
    const names = (await lib.listProjects()).map((project) => project.name)
    assert.equal(names.includes('SCR-TEST-001'), false)
  })
})

test('rejects paths that leave the library', async () => {
  await withLibrary(async (root, lib) => {
    await lib.createProject('SCR-TEST-002')
    await assert.rejects(() => lib.readFile('SCR-TEST-002', '../secret.txt'), /名称无效|路径无效|路径越界/)
    await assert.rejects(() => lib.readFile('SCR-TEST-002', '/etc/passwd'), /路径无效/)
    await assert.rejects(() => lib.createFile('SCR-TEST-002', 'notes.exe'), /只支持/)
    await assert.rejects(() => lib.writeFile('SCR-TEST-002', 'project.json', 'x'.repeat(MAX_SCRIPT_BYTES + 1)), /文件过大/)

    const outside = await mkdtemp(join(tmpdir(), 'scrctl-outside-'))
    try {
      await writeFile(join(outside, 'note.txt'), 'secret')
      await symlink(outside, join(root, 'SCR-TEST-002', 'linked'))
      await assert.rejects(() => lib.readFile('SCR-TEST-002', 'linked/note.txt'), /符号链接|路径越界/)
    } finally {
      await rm(outside, { recursive: true, force: true })
    }
  })
})
