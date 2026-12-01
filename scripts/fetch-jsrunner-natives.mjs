#!/usr/bin/env node
/**
 * 从 AutoJs6 官方插件 APK 提取 OpenCV / Rapid OCR 的原生库到 resources/jsrunner-native/,
 * 供 electron-builder 作为 extraResources 打进安装包(见 electron-builder.yml)。
 *
 *   node scripts/fetch-jsrunner-natives.mjs --opencv=<apk 路径或 URL> --ocr=<apk 路径或 URL>
 *   node scripts/fetch-jsrunner-natives.mjs --opencv=a.apk --opencv=b.apk --ocr=c.apk   # 单 ABI 的 APK 可重复给出
 *   node scripts/fetch-jsrunner-natives.mjs --check                                      # 只显示现有内容
 *
 * 选项:
 *   --libcxx=<dir>   libc++_shared.so 的来源目录,<dir>/<abi>/libc++_shared.so;
 *                    OpenCV 插件不带它,OCR 插件带不带取决于版本。默认依次找 ../AutoJs6/app/src/main/jniLibs
 *   --force          跳过 OpenCV 版本检查
 *   也可以用环境变量 SCRCTL_OPENCV_APK / SCRCTL_OCR_APK(逗号分隔多个)
 *
 * 版本必须是 OpenCV 4.8.0:设备端的 Java 部分(libs/opencv-java-4.8.0.jar)与 JNI 库一一对应。
 */
import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describeManifest, extractApk, fillLibcxx, writeManifest } from './jsrunner-natives.mjs'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const outDir = join(root, 'resources', 'jsrunner-native')

const values = (name) =>
  process.argv.filter((a) => a.startsWith(`--${name}=`)).map((a) => a.slice(name.length + 3))
const list = (name, env) => [...values(name), ...(process.env[env]?.split(',').map((s) => s.trim()).filter(Boolean) ?? [])]

async function load(source) {
  if (/^https?:\/\//.test(source)) {
    console.log(`[natives] 下载 ${source}`)
    const res = await fetch(source)
    if (!res.ok) throw new Error(`下载失败: HTTP ${res.status} ${source}`)
    return Buffer.from(await res.arrayBuffer())
  }
  return readFileSync(resolve(source))
}

async function main() {
  if (process.argv.includes('--check')) {
    const file = join(outDir, 'manifest.json')
    if (!existsSync(file)) return console.log('[natives] 还没有原生库: 先用 --opencv / --ocr 提供插件 APK')
    describeManifest(JSON.parse(readFileSync(file, 'utf8'))).forEach((l) => console.log(`[natives] ${l}`))
    return
  }

  const jobs = [
    ...list('opencv', 'SCRCTL_OPENCV_APK').map((source) => ({ kind: 'opencv', source })),
    ...list('ocr', 'SCRCTL_OCR_APK').map((source) => ({ kind: 'ocr', source }))
  ]
  if (jobs.length === 0) {
    console.error('用法: node scripts/fetch-jsrunner-natives.mjs --opencv=<apk> --ocr=<apk> [--libcxx=<dir>] [--force]')
    process.exit(1)
  }

  mkdirSync(outDir, { recursive: true })
  const force = process.argv.includes('--force')
  for (const { kind, source } of jobs) {
    const written = extractApk(await load(source), outDir, { kind, force, log: (l) => console.log(`[natives] ${l}`) })
    console.log(`[natives] ${source}: ${written.length} 个文件`)
  }

  const libcxxDirs = [...values('libcxx'), join(root, '..', 'AutoJs6', 'app', 'src', 'main', 'jniLibs')]
  for (const dir of libcxxDirs) {
    const filled = fillLibcxx(outDir, resolve(dir))
    filled.forEach((f) => console.log(`[natives] ${f} (来自 ${dir})`))
  }

  const manifest = writeManifest(outDir)
  describeManifest(manifest).forEach((l) => console.log(`[natives] ${l}`))
  const missing = []
  for (const [abi, groups] of Object.entries(manifest.abis)) {
    for (const group of ['opencv', 'ocr']) if (!groups[group]) missing.push(`${abi}/${group}`)
  }
  if (missing.length > 0) {
    console.warn(`[natives] 不完整(缺文件,运行时不会安装): ${missing.join(', ')}`)
    console.warn('[natives] 缺 libc++_shared.so 时请加 --libcxx=<dir>,或补充对应的插件 APK')
  }
}

main().catch((error) => {
  console.error(`[natives] ${error.message}`)
  process.exit(1)
})
