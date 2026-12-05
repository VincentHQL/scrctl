import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import {
  buildManifest,
  checkElf,
  extractApk,
  fillLibcxx,
  readZip,
  writeManifest,
  writeStoredZip
  // @ts-expect-error plain .mjs build script
} from '../scripts/jsrunner-natives.mjs'
import {
  DeviceNatives,
  NativeSyncError,
  currentGroups,
  parseNativeManifest,
  pickAbi,
  statusCommand,
  verifyOutput,
  type NativeAdb,
  type NativeGroup,
  type NativeManifest
} from '../src/main/tasks/nativeLibs.ts'
import { JsRunner, type JsRunnerAdb } from '../src/main/tasks/jsRunner.ts'
import type { TaskRunContext } from '../src/main/tasks/runner.ts'
import type { TaskDef, TaskLogLevel } from '../src/shared/types.ts'

const MACHINES: Record<string, number> = { 'arm64-v8a': 183, 'armeabi-v7a': 40, x86_64: 62 }

/** a file that is an ELF shared object for `abi` as far as the checks look */
function fakeSo(abi: string, tail = ''): Buffer {
  const head = Buffer.alloc(64)
  head.writeUInt32BE(0x7f454c46, 0)
  head.writeUInt16LE(MACHINES[abi], 18)
  return Buffer.concat([head, Buffer.from(tail)])
}

/** an apk is a zip: name -> content */
function fakeApk(entries: Record<string, Buffer | string>): Buffer {
  return writeStoredZip(new Map(Object.entries(entries).map(([name, data]) => [name, Buffer.from(data)])))
}

async function withDir(run: (dir: string) => Promise<void>): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), 'scrctl-natives-'))
  try {
    await run(dir)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

const opencvApk = (abis = ['arm64-v8a', 'armeabi-v7a']): Buffer =>
  fakeApk(Object.fromEntries(abis.map((abi) => [`lib/${abi}/libopencv_java4.so`, fakeSo(abi, 'OpenCV 4.8.0')])))

const ocrApk = (abis = ['arm64-v8a', 'armeabi-v7a']): Buffer =>
  fakeApk({
    ...Object.fromEntries(
      abis.flatMap((abi) => [
        [`lib/${abi}/libonnxruntime.so`, fakeSo(abi, 'onnx')],
        [`lib/${abi}/libRapidOcr.so`, fakeSo(abi, 'rapid')]
      ])
    ),
    'assets/models/det.onnx': 'det-model',
    'assets/models/rec.onnx': 'rec-model',
    'assets/models/keys.txt': 'a\nb\n',
    'classes.dex': 'ignored'
  })

/** the libc++_shared.so source directory the way AutoJs6's jniLibs looks */
async function libcxxDir(dir: string, abis = ['arm64-v8a', 'armeabi-v7a']): Promise<string> {
  const root = join(dir, 'jniLibs')
  for (const abi of abis) {
    await mkdir(join(root, abi), { recursive: true })
    await writeFile(join(root, abi, 'libc++_shared.so'), fakeSo(abi, 'cxx'))
  }
  return root
}

/** resources/jsrunner-native as the fetch script leaves it */
async function bundle(dir: string): Promise<string> {
  const out = join(dir, 'jsrunner-native')
  await mkdir(out, { recursive: true })
  extractApk(opencvApk(), out, { kind: 'opencv' })
  extractApk(ocrApk(), out, { kind: 'ocr' })
  fillLibcxx(out, await libcxxDir(dir))
  writeManifest(out)
  return out
}

/* ---- the build script ---- */

test('the zip writer and reader agree, entries are stored', () => {
  const zip = writeStoredZip(new Map([['assets/models/a.onnx', Buffer.from('aaa')], ['assets/models/b.txt', Buffer.from('bbb')]]))
  const entries: Map<string, () => Buffer> = readZip(zip)
  assert.deepEqual([...entries.keys()], ['assets/models/a.onnx', 'assets/models/b.txt'])
  assert.equal(entries.get('assets/models/a.onnx')!().toString(), 'aaa')
})

test('extracting the plugin apks gives a complete manifest per ABI and group', async () => {
  await withDir(async (dir) => {
    const out = await bundle(dir)
    const manifest = JSON.parse(await readFile(join(out, 'manifest.json'), 'utf8')) as NativeManifest
    assert.equal(manifest.opencvVersion, '4.8.0')
    assert.deepEqual(Object.keys(manifest.abis).sort(), ['armeabi-v7a', 'arm64-v8a'].sort())
    for (const abi of Object.keys(manifest.abis)) {
      const groups = manifest.abis[abi]
      assert.deepEqual(groups.opencv!.files.map((f) => f.name), ['libc++_shared.so', 'libopencv_java4.so'])
      assert.deepEqual(groups.ocr!.files.map((f) => f.name), ['libc++_shared.so', 'libonnxruntime.so', 'libRapidOcr.so', 'models.zip'])
      assert.notEqual(groups.opencv!.digest, groups.ocr!.digest)
    }
    // models.zip keeps the APK paths, so an AssetManager on it reads models/... the way the plugin does
    const models: Map<string, () => Buffer> = readZip(await readFile(join(out, 'models.zip')))
    assert.deepEqual([...models.keys()].sort(), ['assets/models/det.onnx', 'assets/models/keys.txt', 'assets/models/rec.onnx'])
    assert.equal(models.get('assets/models/rec.onnx')!().toString(), 'rec-model')
  })
})

test('a group is listed only while all its files are there', async () => {
  await withDir(async (dir) => {
    const out = join(dir, 'n')
    await mkdir(out)
    extractApk(opencvApk(['arm64-v8a']), out, { kind: 'opencv' })
    // no libc++_shared.so yet: nothing is complete
    assert.deepEqual(buildManifest(out).abis, {})
    fillLibcxx(out, await libcxxDir(dir))
    assert.deepEqual(Object.keys(buildManifest(out).abis['arm64-v8a']), ['opencv'])
  })
})

test('a library of the wrong architecture or version is refused', async () => {
  assert.throws(() => checkElf(fakeSo('x86_64'), 'arm64-v8a', 'x'), /架构/)
  assert.throws(() => checkElf(Buffer.from('not elf at all, not elf at all'), 'arm64-v8a', 'x'), /ELF/)
  await withDir(async (dir) => {
    const wrong = fakeApk({ 'lib/arm64-v8a/libopencv_java4.so': fakeSo('arm64-v8a', 'OpenCV 4.5.1') })
    assert.throws(() => extractApk(wrong, dir, { kind: 'opencv' }), /4\.8\.0/)
    assert.doesNotThrow(() => extractApk(wrong, dir, { kind: 'opencv', force: true }))
    assert.throws(() => extractApk(fakeApk({ 'classes.dex': 'x' }), dir, { kind: 'ocr' }), /没有找到/)
  })
})

/* ---- pure helpers ---- */

const group = (digest: string, ...files: Array<[string, number]>): NativeGroup => ({
  digest,
  files: files.map(([name, size]) => ({ name, src: name, size, sha256: name.padEnd(64, '0') }))
})

test('parseNativeManifest accepts only the current schema', () => {
  assert.equal(parseNativeManifest('nope'), null)
  assert.equal(parseNativeManifest('{"schema":99,"abis":{}}'), null)
  assert.ok(parseNativeManifest('{"schema":1,"opencvVersion":"4.8.0","abis":{}}'))
})

test('the device picks the first of its ABIs that the app has libraries for', () => {
  const manifest = { schema: 1, opencvVersion: '4.8.0', abis: { 'armeabi-v7a': { opencv: group('d', ['a', 1]) } } } as NativeManifest
  assert.equal(pickAbi('arm64-v8a,armeabi-v7a,armeabi', manifest), 'armeabi-v7a')
  assert.equal(pickAbi('x86_64,x86', manifest), null)
  assert.equal(pickAbi('', manifest), null)
})

test('currentGroups needs the same digest and the same sizes', () => {
  const groups: Array<[string, NativeGroup]> = [
    ['opencv', group('D1', ['a.so', 10], ['b.so', 20])],
    ['ocr', group('D2', ['c.so', 5])]
  ]
  const good = '@opencv\nD1\n\na.so 10\nb.so 20\n@ocr\nD2\n\nc.so 5\n'
  assert.deepEqual([...currentGroups(good, groups)].sort(), ['ocr', 'opencv'])
  // another digest, a file of another size, a missing file, a missing directory
  assert.deepEqual([...currentGroups('@opencv\nOLD\n\na.so 10\nb.so 20\n@ocr\nD2\n\nc.so 5\n', groups)], ['ocr'])
  assert.deepEqual([...currentGroups('@opencv\nD1\n\na.so 10\nb.so 21\n@ocr\nD2\n\nc.so 5\n', groups)], ['ocr'])
  assert.deepEqual([...currentGroups('@opencv\nD1\n\na.so 10\n@ocr\nD2\n\nc.so 5\n', groups)], ['ocr'])
  assert.deepEqual([...currentGroups('@opencv\n\n@ocr\n\n', groups)], [])
  assert.deepEqual([...currentGroups('', groups)], [])
})

test('statusCommand reads each group directory once', () => {
  const command = statusCommand('/data/local/tmp/.scrctl', [['opencv', group('D1', ['libc++_shared.so', 1])]])
  assert.match(command, /echo @opencv/)
  assert.match(command, /cat '\/data\/local\/tmp\/\.scrctl\/opencv\/\.native'/)
  assert.match(command, /stat -c '%n %s' 'libc\+\+_shared\.so'/)
})

test('verifyOutput checks sizes, and hashes when the device can compute them', () => {
  const files = [{ name: 'a.so', src: 'a.so', size: 3, sha256: 'a'.repeat(64) }]
  assert.equal(verifyOutput('a.so 3\n', files), null, 'no sha256sum: sizes only')
  assert.equal(verifyOutput(`a.so 3\n${'a'.repeat(64)}  a.so\n`, files), null)
  assert.equal(verifyOutput('a.so 4\n', files), 'a.so')
  assert.equal(verifyOutput(`a.so 3\n${'b'.repeat(64)}  a.so\n`, files), 'a.so')
  assert.equal(verifyOutput('', files), 'a.so')
})

/* ---- installing on a (fake) device ---- */

interface FakeDevice extends NativeAdb {
  calls: string[][]
  /** device directories: path -> file name -> size; the marker is a file `.native` of size 0 and a text in `markers` */
  dirs: Map<string, Map<string, number>>
  markers: Map<string, string>
  abilist: string
  /** pushed file sizes are changed by this, to fake a corrupted transfer */
  corrupt: (remote: string) => number
  pushes: string[]
}

const clean = (text: string): string => text.replaceAll("'", '')

function fakeDevice(): FakeDevice {
  const device: FakeDevice = {
    calls: [],
    dirs: new Map(),
    markers: new Map(),
    abilist: 'arm64-v8a,armeabi-v7a,armeabi',
    corrupt: () => 0,
    pushes: [],
    async run(args) {
      device.calls.push(args)
      const ok = (stdout = ''): { code: number; stdout: string; stderr: string } => ({ code: 0, stdout, stderr: '' })
      const push = args.indexOf('push')
      if (push >= 0) {
        const remote = args[push + 2]
        const size = (await stat(args[push + 1])).size + device.corrupt(remote)
        const dir = remote.slice(0, remote.lastIndexOf('/'))
        const files = device.dirs.get(dir) ?? new Map<string, number>()
        files.set(remote.slice(remote.lastIndexOf('/') + 1), size)
        device.dirs.set(dir, files)
        device.pushes.push(remote)
        return ok()
      }
      const command = clean(args[args.indexOf('shell') + 1] ?? '')
      if (command.startsWith('getprop ro.product.cpu.abilist')) return ok(`${device.abilist}\n`)
      if (command.includes('echo @')) {
        let out = ''
        for (const m of command.matchAll(/echo @(\w+); cat ([^ ]+)\/\.native/g)) {
          const dir = m[2]
          out += `@${m[1]}\n${device.markers.get(dir) ?? ''}\n\n`
          for (const [name, size] of device.dirs.get(dir) ?? []) out += `${name} ${size}\n`
        }
        return ok(out)
      }
      let m = /^rm -rf ([^;]+); mkdir -p (.+)$/.exec(command)
      if (m) {
        device.dirs.delete(m[1])
        device.dirs.set(m[2], new Map())
        return ok()
      }
      m = /^cd ([^ ]+) && stat -c %n %s/.exec(command)
      if (m) {
        let out = ''
        for (const [name, size] of device.dirs.get(m[1]) ?? []) out += `${name} ${size}\n`
        return ok(out)
      }
      m = /^cd ([^ ]+) && chmod 755 .*echo ([0-9a-f]+) > \.native && cd \/ && rm -rf ([^ ]+) && mv ([^ ]+) ([^ ]+)$/.exec(command)
      if (m) {
        device.dirs.set(m[5], device.dirs.get(m[1])!)
        device.dirs.delete(m[1])
        device.markers.set(m[5], m[2])
        return ok()
      }
      m = /^rm -rf (.+)$/.exec(command)
      if (m) {
        device.dirs.delete(m[1])
        return ok()
      }
      return ok()
    }
  }
  return device
}

async function withNatives(
  run: (env: { device: FakeDevice; natives: DeviceNatives; out: string; logs: Array<[TaskLogLevel, string]>; signal: AbortSignal }) => Promise<void>
): Promise<void> {
  await withDir(async (dir) => {
    const out = await bundle(dir)
    const device = fakeDevice()
    let id = 0
    const natives = new DeviceNatives({ adb: device, root: out, newId: () => `t${++id}` })
    const logs: Array<[TaskLogLevel, string]> = []
    await run({ device, natives, out, logs, signal: new AbortController().signal })
  })
}

const base = '/data/local/tmp/.scrctl'

test('the first run installs both groups and checks them', async () => {
  await withNatives(async ({ device, natives, logs, signal }) => {
    await natives.ensure('dev1', signal, (level, text) => void logs.push([level, text]))
    assert.deepEqual([...device.dirs.get(`${base}/opencv`)!.keys()].sort(), ['libc++_shared.so', 'libopencv_java4.so'])
    assert.deepEqual([...device.dirs.get(`${base}/ocr`)!.keys()].sort(), ['libRapidOcr.so', 'libc++_shared.so', 'libonnxruntime.so', 'models.zip'])
    assert.ok(device.markers.get(`${base}/opencv`)!.length === 64)
    assert.ok(![...device.dirs.keys()].some((d) => d.includes('.native-')), 'the temporary directories are gone')
    assert.equal(logs.filter(([level]) => level === 'sys').length, 2)
    assert.ok(logs[0][1].includes('OpenCV') && logs[0][1].includes('arm64-v8a'))
  })
})

test('a later run only checks, and a changed or damaged group is installed again alone', async () => {
  await withNatives(async ({ device, natives, signal }) => {
    const log = (): void => undefined
    await natives.ensure('dev1', signal, log)
    device.pushes.length = 0

    await natives.ensure('dev1', signal, log)
    assert.deepEqual(device.pushes, [], 'nothing to push when the device is current')

    // somebody deleted a library of the OCR directory
    device.dirs.get(`${base}/ocr`)!.delete('libRapidOcr.so')
    await natives.ensure('dev1', signal, log)
    assert.ok(device.pushes.length > 0 && device.pushes.every((p) => p.includes('.native-ocr-')), device.pushes.join())
    assert.ok(device.dirs.get(`${base}/ocr`)!.has('libRapidOcr.so'))

    // an old install of the app: the marker differs
    device.pushes.length = 0
    device.markers.set(`${base}/opencv`, 'old')
    await natives.ensure('dev1', signal, log)
    assert.ok(device.pushes.length > 0 && device.pushes.every((p) => p.includes('.native-opencv-')))
    assert.equal(device.markers.get(`${base}/opencv`)!.length, 64)
  })
})

test('a transfer that does not verify fails, leaves the installed directory alone and cleans up', async () => {
  await withNatives(async ({ device, natives, signal }) => {
    device.dirs.set(`${base}/opencv`, new Map([['libopencv_java4.so', 1]]))
    device.markers.set(`${base}/opencv`, 'previous')
    device.corrupt = (remote) => (remote.endsWith('libopencv_java4.so') ? 1 : 0)
    await assert.rejects(natives.ensure('dev1', signal, () => undefined), (error: Error) => {
      assert.ok(error instanceof NativeSyncError)
      assert.match(error.message, /OpenCV/)
      assert.match(error.message, /libopencv_java4\.so/)
      return true
    })
    assert.equal(device.markers.get(`${base}/opencv`), 'previous')
    assert.deepEqual([...device.dirs.get(`${base}/opencv`)!.entries()], [['libopencv_java4.so', 1]])
    assert.ok(![...device.dirs.keys()].some((d) => d.includes('.native-')))
  })
})

test('a failing adb push becomes a readable error', async () => {
  await withNatives(async ({ device, natives, signal }) => {
    const run = device.run
    device.run = async (args, timeout) => (args.includes('push') ? { code: 1, stdout: '', stderr: 'no space left' } : run(args, timeout))
    await assert.rejects(natives.ensure('dev1', signal, () => undefined), (error: Error) => error instanceof NativeSyncError && /no space left/.test(error.message))
  })
})

test('a device with an unsupported ABI gets a warning, and nothing is pushed', async () => {
  await withNatives(async ({ device, natives, logs, signal }) => {
    device.abilist = 'x86_64,x86'
    await natives.ensure('dev1', signal, (level, text) => void logs.push([level, text]))
    assert.deepEqual(device.pushes, [])
    assert.deepEqual(logs.map(([level]) => level), ['w'])
    assert.ok(logs[0][1].includes('x86_64'))
  })
})

test('without a bundled manifest the device is not touched', async () => {
  await withDir(async (dir) => {
    const device = fakeDevice()
    await new DeviceNatives({ adb: device, root: join(dir, 'missing') }).ensure('dev1', new AbortController().signal, () => undefined)
    assert.deepEqual(device.calls, [])
  })
})

test('the ABI of a device is asked once, and two runs of one device install one after the other', async () => {
  await withNatives(async ({ device, natives, signal }) => {
    const log = (): void => undefined
    await Promise.all([natives.ensure('dev1', signal, log), natives.ensure('dev1', signal, log)])
    assert.equal(device.calls.filter((c) => c.join(' ').includes('getprop')).length, 1)
    assert.equal(device.pushes.filter((p) => p.endsWith('libopencv_java4.so')).length, 1, 'the second run found it installed')
  })
})

test('an aborted run stops installing', async () => {
  await withNatives(async ({ device, natives }) => {
    const controller = new AbortController()
    controller.abort(new Error('stopped'))
    await assert.rejects(natives.ensure('dev1', controller.signal, () => undefined), /stopped/)
    assert.deepEqual(device.pushes, [])
  })
})

/* ---- in the runner ---- */

class QuietAdb implements JsRunnerAdb {
  calls: string[][] = []
  async run(args: string[]): Promise<{ code: number; stdout: string; stderr: string }> {
    this.calls.push(args)
    return { code: 0, stdout: '', stderr: '' }
  }
  spawn(): never {
    throw new Error('the engine must not start')
  }
}

function runnerCtx(): TaskRunContext {
  const task: TaskDef = {
    id: 't_abc',
    name: 'demo',
    project: 'proj',
    entry: 'src/main.js',
    args: '{}',
    deviceArgs: {},
    target: { kind: 'devices', serials: ['dev1'] },
    schedule: { kind: 'manual', enabled: false },
    timeoutSeconds: 0,
    retries: 0,
    nextTaskId: '',
    createdAt: new Date().toISOString()
  }
  return { task, serial: 'dev1', args: {}, signal: new AbortController().signal, running: () => undefined, progress: () => undefined, log: () => undefined }
}

test('a run stops with the reason when the libraries cannot be installed, before it pushes anything', async () => {
  await withDir(async (dir) => {
    await mkdir(join(dir, 'proj'))
    const adb = new QuietAdb()
    const runner = new JsRunner({
      adb,
      jarFile: '/app/resources/jsrunner',
      scriptsRoot: () => dir,
      fileExists: () => true,
      natives: {
        async ensure() {
          throw new NativeSyncError('安装 OpenCV 运行库失败: boom')
        }
      }
    })
    const outcome = await runner.run(runnerCtx())
    assert.equal(outcome.ok, false)
    assert.match(outcome.result, /boom/)
    assert.ok(!adb.calls.some((call) => call.includes('push')), 'the engine and the project are not pushed')
  })
})
