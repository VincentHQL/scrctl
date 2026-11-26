import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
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

test('imports a folder as a project, keeping only usable script files', async () => {
  await withLibrary(async (_root, lib) => {
    const source = await mkdtemp(join(tmpdir(), 'my project '))
    try {
      await mkdir(join(source, 'src'))
      await mkdir(join(source, 'node_modules'))
      await mkdir(join(source, '.git'))
      await writeFile(join(source, 'src', 'main.js'), 'run()\n')
      await writeFile(join(source, 'node_modules', 'dep.js'), 'x')
      await writeFile(join(source, '.git', 'config.txt'), 'x')
      await writeFile(join(source, 'logo.png'), 'x')
      await writeFile(join(source, 'big.js'), 'x'.repeat(MAX_SCRIPT_BYTES + 1))

      const first = await lib.importProject(source)
      assert.match(first.name, /^[A-Za-z0-9][A-Za-z0-9._-]*$/)
      assert.equal(first.imported, 1)
      assert.equal(first.skipped, 2)
      assert.equal(await lib.readFile(first.name, 'src/main.js'), 'run()\n')
      await lib.readFile(first.name, 'project.json')
      await assert.rejects(() => lib.readFile(first.name, 'node_modules/dep.js'))

      const second = await lib.importProject(source)
      assert.notEqual(second.name, first.name)
    } finally {
      await rm(source, { recursive: true, force: true })
    }
  })
})

test('refuses to import a folder without scripts or one inside the library', async () => {
  await withLibrary(async (root, lib) => {
    const empty = await mkdtemp(join(tmpdir(), 'scrctl-empty-'))
    try {
      await writeFile(join(empty, 'photo.png'), 'x')
      await assert.rejects(() => lib.importProject(empty), /没有可导入/)
      assert.equal((await lib.listProjects()).some((project) => project.name.startsWith('scrctl-empty')), false)
    } finally {
      await rm(empty, { recursive: true, force: true })
    }
    await lib.createProject('SCR-TEST-003')
    await assert.rejects(() => lib.importProject(join(root, 'SCR-TEST-003')), /工程库/)
    await assert.rejects(() => lib.importProject(root), /工程库/)
  })
})

test('imports loose files into a project and avoids name clashes', async () => {
  await withLibrary(async (_root, lib) => {
    await lib.createProject('SCR-TEST-004')
    const dir = await mkdtemp(join(tmpdir(), 'scrctl-files-'))
    try {
      await writeFile(join(dir, 'util.js'), 'a')
      await writeFile(join(dir, 'pic.png'), 'x')
      const a = await lib.importFiles('SCR-TEST-004', [join(dir, 'util.js'), join(dir, 'pic.png')])
      assert.deepEqual([a.imported, a.skipped], [1, 1])
      const b = await lib.importFiles('SCR-TEST-004', [join(dir, 'util.js')])
      assert.equal(b.imported, 1)
      assert.equal(await lib.readFile('SCR-TEST-004', 'util.js'), 'a')
      assert.equal(await lib.readFile('SCR-TEST-004', 'util-2.js'), 'a')
      await assert.rejects(() => lib.importFiles('SCR-TEST-004', [join(dir, 'pic.png')]), /没有可导入/)
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })
})

test('renames, duplicates and exports a project', async () => {
  await withLibrary(async (_root, lib) => {
    await lib.createProject('SCR-TEST-005')
    await lib.createFile('SCR-TEST-005', 'a.js')
    await lib.writeFile('SCR-TEST-005', 'a.js', 'one\n')

    await lib.renameProject('SCR-TEST-005', 'SCR-RENAMED')
    assert.equal(await lib.readFile('SCR-RENAMED', 'a.js'), 'one\n')
    assert.match(await lib.readFile('SCR-RENAMED', 'project.json'), /"id": "SCR-RENAMED"/)
    await lib.createProject('SCR-OTHER')
    await assert.rejects(() => lib.renameProject('SCR-RENAMED', 'SCR-OTHER'), /已存在/)
    await assert.rejects(() => lib.renameProject('SCR-RENAMED', '../evil'), /名称无效/)

    const copy = await lib.duplicateProject('SCR-RENAMED')
    assert.equal(copy, 'SCR-RENAMED-copy')
    assert.equal(await lib.readFile(copy, 'a.js'), 'one\n')
    assert.equal(await lib.duplicateProject('SCR-RENAMED'), 'SCR-RENAMED-copy-2')

    const dest = await mkdtemp(join(tmpdir(), 'scrctl-export-'))
    try {
      const out = await lib.exportProject('SCR-RENAMED', dest)
      assert.equal(await readFile(join(out, 'a.js'), 'utf8'), 'one\n')
      const again = await lib.exportProject('SCR-RENAMED', dest)
      assert.notEqual(again, out)
    } finally {
      await rm(dest, { recursive: true, force: true })
    }
  })
})
