#!/usr/bin/env node
/**
 * 下载 Google 官方 platform-tools,只提取 adb(Windows 还需要两个 DLL)到
 * resources/platform-tools/<platform>/,供 electron-builder 作为 extraResources 打进安装包。
 *
 *   node scripts/fetch-platform-tools.mjs                 # 当前平台
 *   node scripts/fetch-platform-tools.mjs --platform=all  # darwin / linux / win32 全部
 *
 * 版本和 SHA-256 固定在下面,升级时一起修改。已存在且版本一致时直接跳过。
 */
import { createHash } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { inflateRawSync } from 'node:zlib'

const VERSION = '37.0.3'

const TARGETS = {
  darwin: {
    zip: 'darwin',
    sha256: 'df21339b9371fef9b19264404338dc686f59a88a1dce634b963da344909001d6',
    files: ['adb']
  },
  linux: {
    zip: 'linux',
    sha256: '214548146cadb2ca3508143d8a1d4be4c59de5bb837253e3ede89ed74cf450d1',
    files: ['adb']
  },
  win32: {
    zip: 'win',
    sha256: '89d108360a3bf2924d3bea837239edaccc22fd6ff5befd3787c4348a9fe4f09d',
    files: ['adb.exe', 'AdbWinApi.dll', 'AdbWinUsbApi.dll']
  }
}

const root = join(dirname(fileURLToPath(import.meta.url)), '..')

/** 读取 zip 中央目录,返回 name -> 解压后的内容。platform-tools 的 zip 只用到 stored / deflate。 */
function readZip(buf, wanted) {
  let eocd = -1
  for (let i = buf.length - 22; i >= 0; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocd = i
      break
    }
  }
  if (eocd < 0) throw new Error('不是有效的 zip 文件')
  const count = buf.readUInt16LE(eocd + 10)
  let p = buf.readUInt32LE(eocd + 16)
  const out = new Map()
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

    const base = name.replace(/^platform-tools\//, '')
    if (!wanted.includes(base)) continue
    const lNameLen = buf.readUInt16LE(localOffset + 26)
    const lExtraLen = buf.readUInt16LE(localOffset + 28)
    const start = localOffset + 30 + lNameLen + lExtraLen
    const data = buf.subarray(start, start + compSize)
    if (method === 0) out.set(base, Buffer.from(data))
    else if (method === 8) out.set(base, inflateRawSync(data))
    else throw new Error(`不支持的压缩方式 ${method}: ${name}`)
  }
  return out
}

async function fetchTarget(platform) {
  const target = TARGETS[platform]
  const dir = join(root, 'resources', 'platform-tools', platform)
  const stamp = join(dir, '.version')
  if (existsSync(stamp) && readFileSync(stamp, 'utf8').trim() === VERSION && target.files.every((f) => existsSync(join(dir, f)))) {
    console.log(`[platform-tools] ${platform}: r${VERSION} 已存在,跳过`)
    return
  }

  const url = `https://dl.google.com/android/repository/platform-tools_r${VERSION}-${target.zip}.zip`
  console.log(`[platform-tools] ${platform}: 下载 ${url}`)
  const res = await fetch(url)
  if (!res.ok) throw new Error(`下载失败: HTTP ${res.status} ${url}`)
  const buf = Buffer.from(await res.arrayBuffer())
  const sha = createHash('sha256').update(buf).digest('hex')
  if (sha !== target.sha256) throw new Error(`SHA-256 不匹配: ${platform}\n  期望 ${target.sha256}\n  实际 ${sha}`)

  const files = readZip(buf, target.files)
  rmSync(dir, { recursive: true, force: true })
  mkdirSync(dir, { recursive: true })
  for (const name of target.files) {
    const data = files.get(name)
    if (!data) throw new Error(`zip 中缺少 ${name}`)
    writeFileSync(join(dir, name), data)
    if (!name.endsWith('.dll') && !name.endsWith('.exe')) chmodSync(join(dir, name), 0o755)
  }
  writeFileSync(stamp, `${VERSION}\n`)
  console.log(`[platform-tools] ${platform}: 已写入 ${dir}`)
}

const arg = process.argv.find((a) => a.startsWith('--platform='))?.slice('--platform='.length)
const platforms = arg === 'all' ? Object.keys(TARGETS) : [arg ?? process.platform]
for (const p of platforms) {
  if (!TARGETS[p]) {
    console.error(`不支持的平台: ${p}(可选 ${Object.keys(TARGETS).join(' / ')} / all)`)
    process.exit(1)
  }
}
for (const p of platforms) await fetchTarget(p)
