// Module resolution hooks that let node:test load renderer / main code that is normally bundled by vite:
// `@/` and `@shared/` aliases, extension-less relative imports and the `electron` module.
import { existsSync } from 'node:fs'
import { dirname, resolve as resolvePath } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = resolvePath(dirname(fileURLToPath(import.meta.url)), '../..')
const electronStub = pathToFileURL(resolvePath(root, 'tests/helpers/electron-stub.mjs')).href

function withExtension(path) {
  for (const candidate of [path, `${path}.ts`, `${path}/index.ts`]) {
    if (existsSync(candidate) && /\.ts$/.test(candidate)) return pathToFileURL(candidate).href
  }
  return null
}

export function resolve(specifier, context, next) {
  if (specifier === 'electron') return { url: electronStub, shortCircuit: true }
  let base = null
  if (specifier.startsWith('@/')) base = resolvePath(root, 'src/renderer/src', specifier.slice(2))
  else if (specifier.startsWith('@shared/')) base = resolvePath(root, 'src/shared', specifier.slice(8))
  else if (specifier.startsWith('.') && context.parentURL?.startsWith('file:')) {
    base = resolvePath(dirname(fileURLToPath(context.parentURL)), specifier)
  }
  if (base) {
    const url = withExtension(base)
    if (url) return { url, shortCircuit: true }
  }
  return next(specifier, context)
}
