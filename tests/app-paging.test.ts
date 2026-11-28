import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mockAppPage } from '../src/main/scrcpy/mockApps.ts'
import {
  APP_PAGE_SIZE,
  appendPage,
  firstPageRequest,
  hasMore,
  nextPageRequest,
  placeholderLetter
} from '../src/renderer/src/services/appPaging.ts'

test('the first page refreshes the list on the device, later pages do not', () => {
  assert.deepEqual(firstPageRequest('cam', false), {
    offset: 0,
    limit: APP_PAGE_SIZE,
    query: 'cam',
    includeSystem: false,
    refresh: true
  })
  assert.deepEqual(nextPageRequest(30, 'cam', true), {
    offset: 30,
    limit: APP_PAGE_SIZE,
    query: 'cam',
    includeSystem: true,
    refresh: false
  })
})

test('there is a next page while fewer apps are shown than match', () => {
  assert.equal(hasMore(0, 0), false)
  assert.equal(hasMore(30, 31), true)
  assert.equal(hasMore(31, 31), false)
})

test('a page is put at its own offset, so a repeated page does not duplicate entries', () => {
  const a = { packageName: 'a', label: 'A', system: false }
  const b = { packageName: 'b', label: 'B', system: false }
  const c = { packageName: 'c', label: 'C', system: false }
  const shown = appendPage([], { total: 3, offset: 0, apps: [a, b] })
  assert.deepEqual(shown, [a, b])
  assert.deepEqual(appendPage(shown, { total: 3, offset: 2, apps: [c] }), [a, b, c])
  assert.deepEqual(appendPage([a, b, c], { total: 3, offset: 2, apps: [c] }), [a, b, c])
})

test('placeholder letter is the first character, also for CJK and empty names', () => {
  assert.equal(placeholderLetter('chrome'), 'C')
  assert.equal(placeholderLetter(' 计算器'), '计')
  assert.equal(placeholderLetter(''), '?')
})

test('the demo device pages through its apps with the same search and filter rules', () => {
  const user: string[] = []
  let offset = 0
  for (;;) {
    const page = mockAppPage({ offset, limit: 30, query: '', includeSystem: false, refresh: offset === 0 })
    assert.ok(page.apps.length <= 30)
    assert.ok(page.apps.every((app) => !app.system))
    user.push(...page.apps.map((app) => app.packageName))
    offset += page.apps.length
    if (!hasMore(offset, page.total)) {
      assert.equal(offset, page.total)
      break
    }
  }
  assert.equal(new Set(user).size, user.length)
  const all = mockAppPage({ offset: 0, limit: 50, query: '', includeSystem: true, refresh: true })
  assert.ok(all.total > user.length)
  const found = mockAppPage({ offset: 0, limit: 50, query: 'CAMERA', includeSystem: true, refresh: true })
  assert.ok(found.total > 0 && found.apps.every((app) => app.label.toLowerCase().includes('camera')))
})
