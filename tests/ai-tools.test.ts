import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { apiSections, docsMarkdownSource, readApiDoc } from '../src/renderer/src/components/studio/ai/apiDoc.ts'
import { renderDocsMarkdown, sectionId } from '../src/renderer/src/components/studio/ai/docsMarkdown.ts'
import {
  applyEdit,
  checkPath,
  checkProject,
  compactMessages,
  diffStats,
  normalizePath,
  parseArgs,
  searchLines,
  sliceLines,
  summarizeArgs,
  truncateText
} from '../src/renderer/src/components/studio/ai/editOps.ts'
import { inlineParts, isApplicable, splitBlocks } from '../src/renderer/src/components/studio/ai/markdown.ts'
import { AI_TOOLS, READ_ONLY_TOOLS } from '../src/renderer/src/components/studio/ai/toolSpecs.ts'

const api = readFileSync('src/renderer/src/components/studio/ai/jsrunner-api.md', 'utf8')
const docsEn = readFileSync('src/renderer/src/components/studio/docs/jsrunner-api-en.md', 'utf8')
const docsZh = readFileSync('src/renderer/src/components/studio/docs/jsrunner-api-zh-CN.md', 'utf8')

test('paths are normalized and checked against the rules of the script library', () => {
  assert.equal(normalizePath('.\\src//main.js/'), 'src/main.js')
  assert.deepEqual(checkPath('src/main.js', true), { ok: true, value: 'src/main.js' })
  assert.deepEqual(checkPath('lib', false), { ok: true, value: 'lib' })
  for (const bad of ['', '  ', '/etc/passwd', 'C:/x.js', '../x.js', 'a/../b.js', '.hidden/x.js', 'a/.env.js', 1, null]) {
    assert.equal(checkPath(bad, true).ok, false, `${String(bad)} must be refused`)
  }
  assert.equal(checkPath('a/b/c/d/e/f/g/h/i/x.js', true).ok, false)
  assert.equal(checkPath('image.png', true).ok, false)
  assert.equal(checkPath('Makefile', true).ok, false)
  assert.equal(checkPath('data.JSON', true).ok, true)
  assert.equal(checkPath('notes.txt', true).ok, true)
  assert.equal(checkProject('my-script.2').ok, true)
  for (const bad of ['', '-x', 'a b', '../x', 'a/b', 5, undefined]) assert.equal(checkProject(bad).ok, false, String(bad))
})

test('an edit needs exactly one match unless replace_all is set', () => {
  const text = 'a = 1\nb = 1\nc = 2\n'
  assert.deepEqual(applyEdit(text, 'c = 2', 'c = 3'), { ok: true, text: 'a = 1\nb = 1\nc = 3\n', count: 1 })
  assert.equal(applyEdit(text, '= 1', '= 9').ok, false)
  assert.deepEqual(applyEdit(text, '= 1', '= 9', true), { ok: true, text: 'a = 9\nb = 9\nc = 2\n', count: 2 })
  assert.equal(applyEdit(text, 'zzz', 'y').ok, false)
  assert.equal(applyEdit(text, '', 'y').ok, false)
  assert.equal(applyEdit(text, 'a', 'a').ok, false)
  // replacement text is literal: no special meaning for $ patterns
  assert.equal((applyEdit('x', 'x', "$& $1 $'") as { text: string }).text, "$& $1 $'")
})

test('search finds lines, case insensitive by default, and refuses a bad regex', () => {
  const text = 'Click(1, 2)\nsleep(500)\nclick(3, 4)'
  const hits = searchLines(text, 'click')
  assert.ok(hits.ok && hits.value.map((hit) => hit.line).join() === '1,3')
  const exact = searchLines(text, 'click', { caseSensitive: true })
  assert.ok(exact.ok && exact.value.length === 1 && exact.value[0].line === 3)
  const pattern = searchLines(text, 'sleep\\(\\d+\\)', { regex: true })
  assert.ok(pattern.ok && pattern.value[0].line === 2)
  assert.equal(searchLines(text, '(', { regex: true }).ok, false)
  assert.equal(searchLines(text, '').ok, false)
})

test('line slices are 1 based and clamped', () => {
  const text = 'a\nb\nc\nd'
  assert.deepEqual(sliceLines(text), { text: 'a\nb\nc\nd', startLine: 1, endLine: 4, totalLines: 4 })
  assert.deepEqual(sliceLines(text, 2, 3), { text: 'b\nc', startLine: 2, endLine: 3, totalLines: 4 })
  assert.deepEqual(sliceLines(text, 3, 99), { text: 'c\nd', startLine: 3, endLine: 4, totalLines: 4 })
  assert.deepEqual(sliceLines(text, 0, 0), { text: 'a', startLine: 1, endLine: 1, totalLines: 4 })
  assert.equal(truncateText('abcdef', 3), 'abc\n... [truncated, 3 more characters]')
  assert.equal(truncateText('abc', 3), 'abc')
})

test('diff statistics count the lines between the common start and end', () => {
  assert.deepEqual(diffStats('a\nb\nc', 'a\nB\nc'), { added: 1, removed: 1 })
  assert.deepEqual(diffStats('', 'a\nb'), { added: 2, removed: 0 })
  assert.deepEqual(diffStats('a\nb', ''), { added: 0, removed: 2 })
  assert.deepEqual(diffStats('a', 'a'), { added: 0, removed: 0 })
  assert.deepEqual(diffStats('a\nb', 'a\nx\ny\nb'), { added: 2, removed: 0 })
})

test('old tool results are blanked when the conversation grows too big, the recent ones are kept', () => {
  const messages = [
    { role: 'system', content: 's' },
    { role: 'user', content: 'u1' },
    { role: 'assistant', content: null, tool_calls: [{ id: '1' }] },
    { role: 'tool', content: 'x'.repeat(500), tool_call_id: '1' },
    { role: 'assistant', content: 'ok' },
    { role: 'user', content: 'u2' },
    { role: 'tool', content: 'y'.repeat(500), tool_call_id: '2' }
  ]
  assert.equal(compactMessages(messages, 10_000), messages)
  const small = compactMessages(messages, 600, 2)
  assert.notEqual(small[3].content, messages[3].content)
  assert.ok((small[3].content ?? '').startsWith('[old tool result'))
  assert.equal(small[3].tool_call_id, '1')
  assert.equal(small[6].content, messages[6].content)
  assert.equal(messages[3].content?.length, 500, 'the input is not changed')
})

test('tool arguments are parsed defensively', () => {
  assert.deepEqual(parseArgs(''), { ok: true, value: {} })
  assert.deepEqual(parseArgs('{"a":1}'), { ok: true, value: { a: 1 } })
  assert.equal(parseArgs('[1]').ok, false)
  assert.equal(parseArgs('{oops').ok, false)
  assert.equal(summarizeArgs({ project: 'p', path: 'src/main.js', content: 'long long' }), 'p src/main.js')
})

test('the API reference is split in sections the assistant can read', () => {
  const names = apiSections(api).map((section) => section.name)
  // DocsPanel and read_api_doc share this file; keep the studio Engine API surface complete.
  for (const name of [
    'overview',
    'project',
    'globals',
    'console',
    'timers',
    'promise and flow',
    'device',
    'app',
    'shell',
    'automator and selector',
    'images and screen capture',
    'ocr',
    'files',
    'storages, sysprops, memory',
    'http',
    'engines and threads',
    'util, base64, crypto, nanoid, fmt, mime, cvt, s13n, text helpers',
    'events and keys',
    'writing guidelines'
  ]) {
    assert.ok(names.includes(name), `missing section ${name}`)
  }
  assert.match(readApiDoc(api).content, /^Sections: overview \|/)
  assert.match(readApiDoc(api, 'images').content, /^## images and screen capture\n/)
  assert.match(readApiDoc(api, 'Device').content, /^## device\n/)
  assert.match(readApiDoc(api, 'automator').content, /^## automator and selector/)
  const unknown = readApiDoc(api, 'nope')
  assert.equal(unknown.ok, false)
  assert.match(unknown.content, /Sections:/)
  // the engine has no UI: the reference must say so, and must not advertise what does not exist
  assert.match(apiSections(api)[0].body, /dialogs/)
  // DocsPanel used to invent device.tap / findText; the real surface uses shell / automator / ocr instead
  assert.match(readApiDoc(api, 'shell').content, /Tap\(/)
  assert.match(readApiDoc(api, 'automator').content, /click\(x, y\)/)
  assert.doesNotMatch(api, /device\.tap|device\.findText/)
})

test('DocsPanel renders the API Markdown with section anchors and filters', () => {
  assert.equal(sectionId('images and screen capture'), 'api-images-and-screen-capture')
  const html = renderDocsMarkdown(api)
  assert.match(html, /<h1>jsrunner API reference/)
  assert.match(html, /<h2 id="api-overview">overview<\/h2>/)
  assert.match(html, /<ul>/)
  assert.match(html, /<code>Tap\(x, y\)<\/code>/)
  assert.match(html, /<pre><code class="language-json">/)
  assert.match(renderDocsMarkdown('**bold** and *em*'), /<strong>bold<\/strong> and <em>em<\/em>/)
  const filtered = docsMarkdownSource(api, 'RapidOCR')
  assert.match(filtered, /^## ocr\n/)
  assert.doesNotMatch(filtered, /^## device\n/m)
  assert.doesNotMatch(filtered, /^## automator/m)
  assert.equal(docsMarkdownSource(api, 'nope-no-match'), '')
  // Panel shows one section body at a time (no leading ##), still markdown-renderable
  const body = apiSections(api).find((section) => section.name === 'shell')?.body ?? ''
  assert.match(renderDocsMarkdown(body), /<code>Tap\(x, y\)<\/code>/)
})

test('Docs panel en/zh Markdown share the same ## section names', () => {
  const enNames = apiSections(docsEn).map((section) => section.name)
  const zhNames = apiSections(docsZh).map((section) => section.name)
  assert.deepEqual(zhNames, enNames)
  assert.ok(enNames.includes('overview'))
  assert.ok(enNames.includes('writing guidelines'))
  assert.match(docsZh, /脚本在 Android/)
  assert.match(renderDocsMarkdown(apiSections(docsZh).find((s) => s.name === 'shell')?.body ?? ''), /<code>Tap\(x, y\)<\/code>/)
})

test('Markdown blocks: text, closed and unclosed code', () => {
  const blocks = splitBlocks('Here:\n```js\nvar a = 1\n```\nDone `x`.\n```\nopen')
  assert.deepEqual(blocks, [
    { type: 'text', text: 'Here:' },
    { type: 'code', lang: 'js', code: 'var a = 1', open: false },
    { type: 'text', text: 'Done `x`.' },
    { type: 'code', lang: '', code: 'open', open: true }
  ])
  assert.deepEqual(splitBlocks(''), [])
  assert.deepEqual(inlineParts('a `b` c `d'), [
    { code: false, text: 'a ' },
    { code: true, text: 'b' },
    { code: false, text: ' c `d' }
  ])
  assert.equal(isApplicable('javascript'), true)
  assert.equal(isApplicable('bash'), false)
})

test('every tool has a schema, and the read only tools are real tools', () => {
  const names = new Set(AI_TOOLS.map((tool) => tool.name))
  assert.equal(names.size, AI_TOOLS.length, 'tool names are unique')
  for (const tool of AI_TOOLS) {
    assert.match(tool.name, /^[a-z_]+$/)
    assert.ok(tool.description.length > 20)
    const schema = tool.parameters as { type: string; properties: Record<string, unknown>; required: string[] }
    assert.equal(schema.type, 'object')
    for (const key of schema.required) assert.ok(key in schema.properties, `${tool.name}: required ${key} is not a property`)
  }
  for (const name of READ_ONLY_TOOLS) assert.ok(names.has(name), name)
  for (const name of ['write_file', 'edit_file', 'delete_path', 'rename_path', 'run_script']) assert.ok(!READ_ONLY_TOOLS.has(name))
})
