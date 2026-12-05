import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readdir, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { createScriptLibrary, MAX_SCRIPT_BYTES } from '../src/main/scripts.ts'
import { readWorkspace, validateWorkspace, writeWorkspace } from '../src/main/workspace.ts'

async function withLibrary(run: (root: string, lib: ReturnType<typeof createScriptLibrary>) => Promise<void>): Promise<void> {
  const root = await mkdtemp(join(tmpdir(), 'scrctl-scripts-'))
  try {
    await run(root, createScriptLibrary(root))
  } finally {
    await rm(root, { recursive: true, force: true })
  }
}

test('lists only first-level folders that hold a project.json', async () => {
  await withLibrary(async (root, lib) => {
    await mkdir(join(root, 'SCR-A', 'src'), { recursive: true })
    await writeFile(
      join(root, 'SCR-A', 'project.json'),
      JSON.stringify({ id: 'SCR-A', entry: 'src/main.js', description: 'first project' })
    )
    await mkdir(join(root, 'SCR-B'))
    await writeFile(join(root, 'SCR-B', 'project.json'), '{ not json')
    await mkdir(join(root, 'no-manifest'))
    await writeFile(join(root, 'no-manifest', 'main.js'), 'run()\n')
    await mkdir(join(root, '.hidden'))
    await writeFile(join(root, '.hidden', 'project.json'), '{}')
    await mkdir(join(root, 'outer', 'SCR-NESTED'), { recursive: true })
    await writeFile(join(root, 'outer', 'SCR-NESTED', 'project.json'), '{}')
    await writeFile(join(root, 'project.json'), '{}')
    await writeFile(join(root, 'README.txt'), 'x')

    assert.deepEqual(await lib.listProjects(), [
      { name: 'SCR-A', description: 'first project', entry: 'src/main.js' },
      { name: 'SCR-B' }
    ])
  })
})

test('reads the args defaults and the argsSchema of a project for the task form', async () => {
  await withLibrary(async (root, lib) => {
    await mkdir(join(root, 'form'))
    await writeFile(
      join(root, 'form', 'project.json'),
      JSON.stringify({ id: 'form', args: { a: 1 }, argsSchema: { a: { label: 'A' } } })
    )
    assert.deepEqual(await lib.readArgsSpec('form'), { defaults: { a: 1 }, schema: { a: { label: 'A' } } })

    await mkdir(join(root, 'wrong-types'))
    await writeFile(join(root, 'wrong-types', 'project.json'), JSON.stringify({ args: [1], argsSchema: 'x' }))
    assert.deepEqual(await lib.readArgsSpec('wrong-types'), { defaults: {}, schema: {} })

    await mkdir(join(root, 'broken'))
    await writeFile(join(root, 'broken', 'project.json'), '{ not json')
    assert.deepEqual(await lib.readArgsSpec('broken'), { defaults: {}, schema: {} })

    await mkdir(join(root, 'no-manifest'))
    assert.deepEqual(await lib.readArgsSpec('no-manifest'), { defaults: {}, schema: {} })

    await mkdir(join(root, 'huge'))
    await writeFile(join(root, 'huge', 'project.json'), JSON.stringify({ args: { a: 'x'.repeat(MAX_SCRIPT_BYTES) } }))
    assert.deepEqual(await lib.readArgsSpec('huge'), { defaults: {}, schema: {} })

    await assert.rejects(lib.readArgsSpec('../outside'))
  })
})

test('an empty workspace has no projects and nothing is seeded into it', async () => {
  await withLibrary(async (root, lib) => {
    assert.deepEqual(await lib.listProjects(), [])
    assert.deepEqual(await readdir(root), [])
  })
})

test('a project created in the workspace shows up in the list', async () => {
  await withLibrary(async (_root, lib) => {
    await lib.createProject('SCR-NEW-001')
    const projects = await lib.listProjects()
    assert.deepEqual(projects.map((project) => project.name), ['SCR-NEW-001'])
    assert.equal(projects[0].entry, 'src/main.js')
  })
})

test('without a workspace every operation asks for one', async () => {
  const lib = createScriptLibrary(null)
  assert.equal(lib.getRoot(), null)
  await assert.rejects(() => lib.listProjects(), /工作区/)
  await assert.rejects(() => lib.createProject('SCR-X'), /工作区/)
  await assert.rejects(() => lib.readFile('SCR-X', 'a.js'), /工作区/)
})

test('the workspace can be switched, and a missing folder is reported', async () => {
  await withLibrary(async (root, lib) => {
    await lib.createProject('SCR-FIRST')
    const other = await mkdtemp(join(tmpdir(), 'scrctl-other-'))
    try {
      lib.setRoot(other)
      assert.deepEqual(await lib.listProjects(), [])
      await lib.createProject('SCR-SECOND')
      assert.deepEqual((await lib.listProjects()).map((project) => project.name), ['SCR-SECOND'])
      lib.setRoot(root)
      assert.deepEqual((await lib.listProjects()).map((project) => project.name), ['SCR-FIRST'])
    } finally {
      await rm(other, { recursive: true, force: true })
    }
    lib.setRoot(join(root, 'gone'))
    await assert.rejects(() => lib.listProjects(), /不存在/)
  })
})

test('the workspace choice is remembered and validated', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'scrctl-ws-'))
  try {
    const file = join(dir, 'state', 'scripts-workspace.json')
    assert.equal(readWorkspace(file), null)
    writeWorkspace(file, dir)
    assert.equal(readWorkspace(file), dir)
    assert.equal(await validateWorkspace(dir), await realpath(dir))
    await assert.rejects(() => validateWorkspace(join(dir, 'missing')), /不是文件夹/)
    await assert.rejects(() => validateWorkspace(file), /不是文件夹/)
    await assert.rejects(() => validateWorkspace('relative/path'), /不是文件夹/)
    await assert.rejects(() => validateWorkspace(undefined), /不是文件夹/)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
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
      // Windows only lets accounts with the symlink privilege create links: without it there is nothing to refuse
      const linked = await symlink(outside, join(root, 'SCR-TEST-002', 'linked'), 'junction').then(
        () => true,
        (error: NodeJS.ErrnoException) => {
          if (process.platform === 'win32' && error.code === 'EPERM') return false
          throw error
        }
      )
      if (linked) await assert.rejects(() => lib.readFile('SCR-TEST-002', 'linked/note.txt'), /符号链接|路径越界/)
    } finally {
      await rm(outside, { recursive: true, force: true })
    }
  })
})

test('imports a folder as a project, keeping script and image files', async () => {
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
      assert.equal(first.imported, 2)
      assert.equal(first.skipped, 1)
      assert.equal(await lib.readFile(first.name, 'src/main.js'), 'run()\n')
      assert.match(await lib.readImage(first.name, 'logo.png'), /^data:image\/png;base64,/)
      await lib.readFile(first.name, 'project.json')
      await assert.rejects(() => lib.readFile(first.name, 'node_modules/dep.js'))

      const second = await lib.importProject(source)
      assert.notEqual(second.name, first.name)
    } finally {
      await rm(source, { recursive: true, force: true })
    }
  })
})

test('refuses to import a folder without openable files or one inside the library', async () => {
  await withLibrary(async (root, lib) => {
    const empty = await mkdtemp(join(tmpdir(), 'scrctl-empty-'))
    try {
      await writeFile(join(empty, 'notes.exe'), 'x')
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
      await writeFile(join(dir, 'notes.exe'), 'x')
      const a = await lib.importFiles('SCR-TEST-004', [join(dir, 'util.js'), join(dir, 'pic.png'), join(dir, 'notes.exe')])
      assert.deepEqual([a.imported, a.skipped], [2, 1])
      const b = await lib.importFiles('SCR-TEST-004', [join(dir, 'util.js')])
      assert.equal(b.imported, 1)
      assert.equal(await lib.readFile('SCR-TEST-004', 'util.js'), 'a')
      assert.equal(await lib.readFile('SCR-TEST-004', 'util-2.js'), 'a')
      assert.match(await lib.readImage('SCR-TEST-004', 'pic.png'), /^data:image\/png;base64,/)
      await assert.rejects(() => lib.importFiles('SCR-TEST-004', [join(dir, 'notes.exe')]), /没有可导入/)
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })
})

test('lists and previews image templates in a project', async () => {
  await withLibrary(async (root, lib) => {
    await lib.createProject('SCR-IMG')
    await mkdir(join(root, 'SCR-IMG', 'templates'), { recursive: true })
    // minimal 1x1 PNG
    const png = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
      'base64'
    )
    await writeFile(join(root, 'SCR-IMG', 'templates', 'btn.png'), png)
    const tree = await lib.readTree('SCR-IMG')
    const templates = tree.find((node) => node.path === 'templates')
    assert.ok(templates?.children?.some((node) => node.path === 'templates/btn.png'))
    const dataUrl = await lib.readImage('SCR-IMG', 'templates/btn.png')
    assert.match(dataUrl, /^data:image\/png;base64,/)
    await assert.rejects(() => lib.readFile('SCR-IMG', 'templates/btn.png'), /只支持/)
    await assert.rejects(() => lib.readImage('SCR-IMG', 'project.json'), /只支持/)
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
