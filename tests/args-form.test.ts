import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  buildArgFields,
  coerceValue,
  formatValue,
  groupArgFields,
  optionIndex,
  parseArgsText,
  undeclaredKeys,
  type ArgField
} from '../src/shared/argsForm.ts'

const byKey = (fields: ArgField[], key: string): ArgField => {
  const field = fields.find((f) => f.key === key)
  assert.ok(field, `field ${key}`)
  return field
}

test('infers the control from the default value', () => {
  const fields = buildArgFields(
    { name: 'a', note: 'a\nb', count: 3, ratio: 0.5, on: false, pos: [1, 2], conf: { a: 1 }, nothing: null },
    {}
  )
  assert.deepEqual(
    fields.map((f) => [f.key, f.type]),
    [
      ['name', 'string'],
      ['note', 'text'],
      ['count', 'integer'],
      ['ratio', 'number'],
      ['on', 'boolean'],
      ['pos', 'json'],
      ['conf', 'json'],
      ['nothing', 'json']
    ]
  )
  assert.equal(byKey(fields, 'count').default, 3)
  assert.equal(byKey(fields, 'count').label, 'count')
})

test('the schema adds labels, limits, groups and choices', () => {
  const fields = buildArgFields(
    { scene: 'qihao', level: 60 },
    {
      scene: { label: '场景', group: '基础', description: ' pick one ', options: ['qihao', { value: 'skill', label: '技能' }, { nope: 1 }] },
      level: { type: 'integer', min: 1, max: 100, placeholder: '60' }
    }
  )
  const scene = byKey(fields, 'scene')
  assert.equal(scene.type, 'select')
  assert.equal(scene.label, '场景')
  assert.equal(scene.group, '基础')
  assert.equal(scene.description, 'pick one')
  assert.deepEqual(scene.options, [
    { value: 'qihao', label: 'qihao' },
    { value: 'skill', label: '技能' }
  ])
  const level = byKey(fields, 'level')
  assert.deepEqual([level.type, level.min, level.max, level.placeholder], ['integer', 1, 100, '60'])
})

test('hidden and reserved keys are left out, declared-only keys follow the defaults', () => {
  const fields = buildArgFields({ a: 1, secret: 'x', _serial: 'abc' }, { secret: { hidden: true }, extra: { label: 'Extra' }, _serial: {} })
  assert.deepEqual(
    fields.map((f) => f.key),
    ['a', 'extra']
  )
  assert.equal(byKey(fields, 'extra').type, 'string')
  assert.equal('default' in byKey(fields, 'extra'), false)
})

test('nonsense declarations fall back to what the default suggests', () => {
  const fields = buildArgFields(
    { a: 1, b: 'x', c: true, d: 2 },
    {
      a: { type: 'colour', min: 'low' },
      b: { type: 'select', options: [] },
      c: { type: 'select', options: 'yes' },
      d: { label: 42, description: {}, group: '  ', min: Number.NaN, type: 'integer' },
      e: 'not an object'
    }
  )
  assert.equal(byKey(fields, 'a').type, 'integer')
  assert.equal(byKey(fields, 'a').min, undefined)
  assert.equal(byKey(fields, 'b').type, 'string')
  assert.equal(byKey(fields, 'c').type, 'boolean')
  const d = byKey(fields, 'd')
  assert.deepEqual([d.label, d.description, d.group, d.min], ['d', undefined, undefined, undefined])
  assert.equal(byKey(fields, 'e').type, 'string')
})

test('limits only apply to number fields, options only to select fields', () => {
  const fields = buildArgFields({ a: 'x', b: 'y' }, { a: { min: 1, max: 2, options: ['x'], type: 'string' }, b: { type: 'select', options: ['y', 'z'] } })
  const a = byKey(fields, 'a')
  assert.deepEqual([a.min, a.max, a.options], [undefined, undefined, undefined])
  assert.equal(byKey(fields, 'b').options?.length, 2)
})

test('groups keep the order of first appearance and the nameless one leads', () => {
  const fields = buildArgFields({ a: 1, b: 2, c: 3, d: 4 }, { a: { group: 'X' }, b: {}, c: { group: 'Y' }, d: { group: 'X' } })
  assert.deepEqual(
    groupArgFields(fields).map((g) => [g.name, g.fields.map((f) => f.key)]),
    [
      ['', ['b']],
      ['X', ['a', 'd']],
      ['Y', ['c']]
    ]
  )
})

test('numbers are parsed and checked against type and range', () => {
  const [count, ratio] = buildArgFields({ count: 1, ratio: 0.5 }, { count: { min: 1, max: 10 } })
  assert.deepEqual(coerceValue(count, '5'), { ok: true, unset: false, value: 5 })
  assert.deepEqual(coerceValue(count, ' 7 '), { ok: true, unset: false, value: 7 })
  assert.deepEqual(coerceValue(count, ''), { ok: true, unset: true })
  assert.deepEqual(coerceValue(count, 'abc'), { ok: false, error: { code: 'notNumber' } })
  assert.deepEqual(coerceValue(count, '2.5'), { ok: false, error: { code: 'notInteger' } })
  assert.deepEqual(coerceValue(count, '0'), { ok: false, error: { code: 'min', limit: 1 } })
  assert.deepEqual(coerceValue(count, '11'), { ok: false, error: { code: 'max', limit: 10 } })
  assert.deepEqual(coerceValue(ratio, '2.5'), { ok: true, unset: false, value: 2.5 })
  assert.deepEqual(coerceValue(ratio, 'Infinity'), { ok: false, error: { code: 'notNumber' } })
})

test('JSON fields parse, text fields keep what was typed', () => {
  const [pos, name] = buildArgFields({ pos: [1, 2], name: 'a' }, {})
  assert.deepEqual(coerceValue(pos, '[3, 4]'), { ok: true, unset: false, value: [3, 4] })
  assert.deepEqual(coerceValue(pos, '  '), { ok: true, unset: true })
  assert.deepEqual(coerceValue(pos, '[3,'), { ok: false, error: { code: 'invalidJson' } })
  assert.deepEqual(coerceValue(name, ''), { ok: true, unset: false, value: '' })
  assert.deepEqual(coerceValue(name, ' x '), { ok: true, unset: false, value: ' x ' })
})

test('values are shown and options found', () => {
  const [pos, scene] = buildArgFields({ pos: [1, 2], scene: 'b' }, { scene: { options: ['a', 'b'] } })
  assert.equal(formatValue(pos, [1, 2]), '[1,2]')
  assert.equal(formatValue(scene, 'b'), 'b')
  assert.equal(formatValue(scene, undefined), '')
  assert.equal(optionIndex(scene, 'b'), 1)
  assert.equal(optionIndex(scene, 'zzz'), -1)
  assert.equal(optionIndex(pos, 1), -1)
})

test('the arguments text parses to an object or null', () => {
  assert.deepEqual(parseArgsText(''), {})
  assert.deepEqual(parseArgsText('{"a":1}'), { a: 1 })
  assert.equal(parseArgsText('[1]'), null)
  assert.equal(parseArgsText('{ no'), null)
  assert.equal(parseArgsText('null'), null)
})

test('keys without a field are reported', () => {
  const fields = buildArgFields({ a: 1 }, {})
  assert.deepEqual(undeclaredKeys({ a: 2, b: 3, c: 4 }, fields), ['b', 'c'])
})
