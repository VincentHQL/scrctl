/**
 * 把 OpenCV / Rapid OCR 的原生库整理成 resources/jsrunner-native/,供 electron-builder 打进安装包,
 * 运行时由 src/main/tasks/nativeLibs.ts 按设备 ABI 推送到 /data/local/tmp/.scrctl/{opencv,ocr}。
 *
 * 来源是 AutoJs6 的官方插件 APK(OpenCV 插件、Rapid OCR 插件);同一个目录可以多次整理,每次只处理给出的 APK,
 * 最后按目录里现有的文件重新生成 manifest.json,所以单 ABI 的 APK 也可以一个一个加。
 *
 * 目录布局:
 *   <out>/<abi>/libc++_shared.so  libopencv_java4.so  libonnxruntime.so  libRapidOcr.so
 *   <out>/models.zip                 (ABI 无关:APK 的 assets/models/* 原样放进 zip,条目名为 assets/models/...)
 *   <out>/manifest.json
 *
 * 各组需要的文件必须和设备端引擎一致:
 *   OpenCV  jsrunner/autojs-stubs/.../OpenCvPluginHost.kt   (LIBRARIES)
 *   OCR     jsrunner/src/main/java/com/scrctl/jsrunner/ocr/RapidOcrRuntime.kt (NATIVE_LIBRARIES + MODELS_ZIP)
 */
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join, posix } from 'node:path'
import { crc32, inflateRawSync } from 'node:zlib'

export const OPENCV_VERSION = '4.8.0'
export const SCHEMA = 1

/** group -> files in the device directory (`models.zip` lives in `<out>/`, everything else in `<out>/<abi>/`) */
export const GROUPS = {
  opencv: ['libc++_shared.so', 'libopencv_java4.so'],
  ocr: ['libc++_shared.so', 'libonnxruntime.so', 'libRapidOcr.so', 'models.zip']
}

/** ELF e_machine of each ABI, to catch a library of the wrong architecture */
const MACHINE = { 'arm64-v8a': 183, 'armeabi-v7a': 40, armeabi: 40, x86_64: 62, x86: 3 }

/* ---------- zip ---------- */

/** the entries of a zip as `Map<name, () => Buffer>` (stored and deflate only) */
export function readZip(buf) {
  let eocd = -1
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 22 - 65535); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocd = i
      break
    }
  }
  if (eocd < 0) throw new Error('不是有效的 zip/apk 文件')
  const count = buf.readUInt16LE(eocd + 10)
  let p = buf.readUInt32LE(eocd + 16)
  const entries = new Map()
  for (let n = 0; n < count; n++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error('zip 中央目录损坏')
    const method = buf.readUInt16LE(p + 10)
    const compSize = buf.readUInt32LE(p + 20)
    const nameLen = buf.readUInt16LE(p + 28)
    const extraLen = buf.readUInt16LE(p + 30)
    const commentLen = buf.readUInt16LE(p + 32)
    const localOffset = buf.readUInt32LE(p + 42)
    const name = buf.toString('utf8', p + 46, p + 46 + nameLen)
    p += 46 + nameLen + extraLen + commentLen
    entries.set(name, () => {
      const start = localOffset + 30 + buf.readUInt16LE(localOffset + 26) + buf.readUInt16LE(localOffset + 28)
      const data = buf.subarray(start, start + compSize)
      if (method === 0) return Buffer.from(data)
      if (method === 8) return inflateRawSync(data)
      throw new Error(`不支持的压缩方式 ${method}: ${name}`)
    })
  }
  return entries
}

/** a zip with every entry stored: an AssetManager maps it directly, and the models do not compress anyway */
export function writeStoredZip(files) {
  const locals = []
  const centrals = []
  let offset = 0
  for (const [name, data] of files) {
    const nameBuf = Buffer.from(name, 'utf8')
    const crc = crc32(data)
    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(20, 4)
    local.writeUInt16LE(0x0800, 6) // UTF-8 names
    local.writeUInt16LE(0, 8) // stored
    local.writeUInt16LE(0, 10)
    local.writeUInt16LE(0x21, 12) // 1980-01-01
    local.writeUInt32LE(crc, 14)
    local.writeUInt32LE(data.length, 18)
    local.writeUInt32LE(data.length, 22)
    local.writeUInt16LE(nameBuf.length, 26)
    locals.push(local, nameBuf, data)

    const central = Buffer.alloc(46)
    central.writeUInt32LE(0x02014b50, 0)
    central.writeUInt16LE(20, 4)
    central.writeUInt16LE(20, 6)
    central.writeUInt16LE(0x0800, 8)
    central.writeUInt16LE(0, 10)
    central.writeUInt16LE(0, 12)
    central.writeUInt16LE(0x21, 14)
    central.writeUInt32LE(crc, 16)
    central.writeUInt32LE(data.length, 20)
    central.writeUInt32LE(data.length, 24)
    central.writeUInt16LE(nameBuf.length, 28)
    central.writeUInt32LE(offset, 42)
    centrals.push(central, nameBuf)
    offset += local.length + nameBuf.length + data.length
  }
  const centralBuf = Buffer.concat(centrals)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(files.size, 8)
  end.writeUInt16LE(files.size, 10)
  end.writeUInt32LE(centralBuf.length, 12)
  end.writeUInt32LE(offset, 16)
  return Buffer.concat([...locals, centralBuf, end])
}

/* ---------- checks ---------- */

export const sha256 = (data) => createHash('sha256').update(data).digest('hex')

/** throws unless `data` is an ELF shared object for the ABI */
export function checkElf(data, abi, name) {
  if (data.length < 20 || data.readUInt32BE(0) !== 0x7f454c46) throw new Error(`${name} 不是 ELF 文件`)
  const machine = data.readUInt16LE(18)
  if (MACHINE[abi] !== undefined && machine !== MACHINE[abi]) {
    throw new Error(`${name} 的架构 (e_machine=${machine}) 与 ${abi} 不符`)
  }
}

/* ---------- extraction ---------- */

const LIB_ENTRY = /^(?:lib|libs)\/([^/]+)\/([^/]+\.so)$/

/**
 * Takes what the plugin APKs have to offer into `outDir`. `libcxx(abi)` may supply `libc++_shared.so` when no APK has it
 * (the OpenCV plugin leaves it out on purpose). Returns what was written.
 */
export function extractApk(apk, outDir, { kind, force = false, log = () => undefined }) {
  const entries = readZip(apk)
  const written = []
  const wanted = new Set(GROUPS[kind])
  wanted.delete('models.zip')
  for (const [name, read] of entries) {
    const m = LIB_ENTRY.exec(name)
    if (!m || !wanted.has(m[2])) continue
    const [, abi, file] = m
    const data = read()
    checkElf(data, abi, `${kind}:${name}`)
    if (kind === 'opencv' && file === 'libopencv_java4.so' && !force && !data.includes(OPENCV_VERSION)) {
      throw new Error(`${name} 看起来不是 OpenCV ${OPENCV_VERSION}(Java 部分是 ${OPENCV_VERSION},版本必须一致;确认无误可加 --force)`)
    }
    mkdirSync(join(outDir, abi), { recursive: true })
    writeFileSync(join(outDir, abi, file), data)
    written.push(`${abi}/${file}`)
    log(`${kind}: ${abi}/${file} (${data.length} bytes)`)
  }
  if (kind === 'ocr') {
    const models = new Map()
    for (const [name, read] of entries) {
      if (name.startsWith('assets/models/') && !name.endsWith('/')) models.set(name, read())
    }
    if (models.size > 0) {
      if (![...models.keys()].some((n) => n.endsWith('.onnx'))) throw new Error('assets/models 中没有 .onnx 模型,不像 Rapid OCR 插件')
      mkdirSync(outDir, { recursive: true })
      writeFileSync(join(outDir, 'models.zip'), writeStoredZip(models))
      written.push('models.zip')
      log(`ocr: models.zip (${models.size} files)`)
    }
  }
  if (written.length === 0) throw new Error(`${kind} 插件 APK 中没有找到需要的文件(${[...GROUPS[kind]].join(', ')})`)
  return written
}

/** copies `libc++_shared.so` of `<dir>/<abi>/` for every ABI that has a group file but no C++ runtime yet */
export function fillLibcxx(outDir, libcxxDir) {
  const filled = []
  for (const abi of abiDirs(outDir)) {
    const target = join(outDir, abi, 'libc++_shared.so')
    if (existsSync(target)) continue
    const source = join(libcxxDir, abi, 'libc++_shared.so')
    if (!existsSync(source)) continue
    const data = readFileSync(source)
    checkElf(data, abi, source)
    writeFileSync(target, data)
    filled.push(`${abi}/libc++_shared.so`)
  }
  return filled
}

function abiDirs(outDir) {
  if (!existsSync(outDir)) return []
  return readdirSync(outDir, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
}

/* ---------- manifest ---------- */

/** the manifest of what `outDir` holds now: a group is listed for an ABI only when all its files are there */
export function buildManifest(outDir) {
  const abis = {}
  for (const abi of abiDirs(outDir).sort()) {
    const groups = {}
    for (const [group, names] of Object.entries(GROUPS)) {
      const files = []
      for (const name of names) {
        const src = name === 'models.zip' ? 'models.zip' : posix.join(abi, name)
        const path = join(outDir, ...src.split('/'))
        if (!existsSync(path)) break
        const data = readFileSync(path)
        files.push({ name, src, size: data.length, sha256: sha256(data) })
      }
      if (files.length !== names.length) continue
      const digest = sha256(files.map((f) => `${f.name}:${f.sha256}\n`).join(''))
      groups[group] = { digest, files }
    }
    if (Object.keys(groups).length > 0) abis[abi] = groups
  }
  return { schema: SCHEMA, opencvVersion: OPENCV_VERSION, abis }
}

export function writeManifest(outDir) {
  const manifest = buildManifest(outDir)
  if (Object.keys(manifest.abis).length === 0) rmSync(join(outDir, 'manifest.json'), { force: true })
  else writeFileSync(join(outDir, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n')
  return manifest
}

/** a one line summary per ABI and group, for the console */
export function describeManifest(manifest) {
  const lines = []
  for (const [abi, groups] of Object.entries(manifest.abis)) {
    for (const [group, info] of Object.entries(groups)) {
      const bytes = info.files.reduce((n, f) => n + f.size, 0)
      lines.push(`${abi} ${group}: ${info.files.length} files, ${(bytes / 1048576).toFixed(1)} MB`)
    }
  }
  return lines
}
