import assert from 'node:assert/strict'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { MESSAGES, localeFromTag, resolveLocale, setLocale, translate, tr } from '../src/shared/i18n.ts'
import { parseTargets } from '../src/shared/address.ts'
import { scheduleText, validateSchedule } from '../src/shared/schedule.ts'

type Tree = { [key: string]: string | Tree }

function flatten(tree: Tree, prefix = '', into: Record<string, string> = {}): Record<string, string> {
  for (const [key, value] of Object.entries(tree)) {
    const path = prefix ? `${prefix}.${key}` : key
    if (typeof value === 'string') into[path] = value
    else flatten(value, path, into)
  }
  return into
}

const zh = flatten(MESSAGES['zh-CN'] as Tree)
const en = flatten(MESSAGES.en as Tree)

const placeholders = (text: string): string[] => [...new Set([...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]))].sort()

test('zh-CN and en define exactly the same keys', () => {
  assert.deepEqual(Object.keys(en).sort(), Object.keys(zh).sort())
})

test('no message is empty, and both languages use the same placeholders', () => {
  for (const [key, text] of Object.entries(zh)) {
    assert.ok(text.length > 0, `${key} is empty in zh-CN`)
    assert.ok(en[key].length > 0, `${key} is empty in en`)
    const plural = en[key].split(' | ')
    for (const part of plural) {
      // every placeholder of a part must exist in the Chinese message, and the other way round for the first one
      for (const name of placeholders(part)) assert.ok(placeholders(text).includes(name), `${key}: {${name}} is unknown in zh-CN`)
    }
    for (const name of placeholders(text)) {
      assert.ok(plural.every((part) => placeholders(part).includes(name)) || plural.some((part) => placeholders(part).includes(name)), `${key}: {${name}} is missing in en`)
    }
  }
})

test('messages avoid the characters vue-i18n treats specially', () => {
  for (const [locale, messages] of [['zh-CN', zh], ['en', en]] as const) {
    for (const [key, text] of Object.entries(messages)) {
      assert.ok(!/[@$]/.test(text), `${locale} ${key} contains @ or $`)
      assert.ok(!/\|/.test(text.replaceAll(' | ', '')), `${locale} ${key} contains a stray |`)
    }
  }
})

function sourceFiles(dir: string, into: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) {
      if (name !== 'locales' && name !== 'node_modules') sourceFiles(path, into)
    } else if (/\.(ts|vue)$/.test(name) && !name.endsWith('.d.ts')) into.push(path)
  }
  return into
}

test('every message key used in the source exists', () => {
  const known = Object.keys(zh)
  const used = new Set<string>()
  const call = /(?<![\w.])(?:\$t|t|tn|tr|te)\(\s*(['`])([A-Za-z][\w.]*(?:\$\{[^}]*\}[\w.]*)*)\1/g
  for (const file of sourceFiles('src')) {
    const text = readFileSync(file, 'utf8')
    for (const match of text.matchAll(call)) {
      if (match[2].includes('.')) used.add(match[2])
    }
  }
  assert.ok(used.size > 100, 'the scan should find the message keys')
  for (const key of used) {
    if (key.includes('${')) {
      const prefix = key.slice(0, key.indexOf('${'))
      assert.ok(known.some((k) => k.startsWith(prefix)), `no key starts with ${prefix}`)
    } else {
      assert.ok(known.includes(key), `missing message ${key}`)
    }
  }
})

test('locale detection: Chinese stays Chinese, everything else is English', () => {
  assert.equal(localeFromTag('zh-CN'), 'zh-CN')
  assert.equal(localeFromTag('zh-Hans-CN'), 'zh-CN')
  assert.equal(localeFromTag('en-US'), 'en')
  assert.equal(localeFromTag('fr'), 'en')
  assert.equal(localeFromTag(undefined), 'en')
  assert.equal(resolveLocale('system', 'zh-TW'), 'zh-CN')
  assert.equal(resolveLocale('en', 'zh-CN'), 'en')
})

test('translate fills placeholders, picks plurals and falls back to the key', () => {
  assert.equal(translate('en', 'tasks.detail.runningCount', { n: 3 }), '3 running')
  assert.equal(translate('zh-CN', 'tasks.detail.runningCount', { n: 3 }), '3 台运行中')
  assert.equal(translate('en', 'studio.status.errors', { n: 1 }), '1 error')
  assert.equal(translate('en', 'studio.status.errors', { n: 2 }), '2 errors')
  assert.equal(translate('en', 'no.such.key'), 'no.such.key')
})

test('shared helpers follow the active language', () => {
  try {
    setLocale('en')
    assert.equal(scheduleText({ kind: 'manual', enabled: false }), 'Manual only')
    assert.equal(scheduleText({ kind: 'interval', enabled: true, everyMinutes: 60 }), 'Every 60 min')
    assert.equal(validateSchedule({ kind: 'daily', enabled: true, time: 'x' }), 'Set a valid daily run time')
    assert.equal(tr('time.today'), 'Today')
    const many = Array.from({ length: 258 }, (_, i) => `10.0.${Math.floor(i / 250)}.${(i % 250) + 1}`).join(' ')
    assert.match(parseTargets(many).invalid.join(''), /over the limit/)
    setLocale('zh-CN')
    assert.equal(scheduleText({ kind: 'manual', enabled: false }), '仅手动')
    assert.equal(tr('time.today'), '今天')
  } finally {
    setLocale('zh-CN')
  }
})
