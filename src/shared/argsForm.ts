/**
 * The task argument form. A project describes its arguments in `project.json`: `args` holds the defaults,
 * the optional `argsSchema` adds a label, a description, limits or a fixed set of choices per key.
 * Everything here is pure, so the main process, the editor and the tests share it.
 */

/** The task arguments the runner fills in itself; the form never shows or sets them. */
export const RESERVED_ARGS: ReadonlySet<string> = new Set(['_serial'])

export type ArgFieldType = 'string' | 'text' | 'password' | 'number' | 'integer' | 'boolean' | 'select' | 'json'

const FIELD_TYPES: ReadonlySet<string> = new Set<ArgFieldType>(['string', 'text', 'password', 'number', 'integer', 'boolean', 'select', 'json'])

export type ArgChoice = string | number | boolean

export interface ArgOption {
  value: ArgChoice
  label: string
}

export interface ArgField {
  key: string
  type: ArgFieldType
  label: string
  description?: string
  group?: string
  placeholder?: string
  min?: number
  max?: number
  /** only for `select` */
  options?: ArgOption[]
  /** the project's default; undefined when `args` has no such key */
  default?: unknown
}

/** What `scripts.argsSpec` returns: the `args` defaults and the raw `argsSchema` of a project. */
export interface ArgsSpec {
  defaults: Record<string, unknown>
  schema: Record<string, unknown>
}

export const EMPTY_ARGS_SPEC: ArgsSpec = { defaults: {}, schema: {} }

const MAX_TEXT = 500
const MAX_OPTIONS = 200

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

function text(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  return trimmed ? trimmed.slice(0, MAX_TEXT) : undefined
}

function finite(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

/** The control a default value asks for when `argsSchema` says nothing. */
export function inferType(value: unknown): ArgFieldType {
  switch (typeof value) {
    case 'string':
      return value.includes('\n') ? 'text' : 'string'
    case 'number':
      return Number.isInteger(value) ? 'integer' : 'number'
    case 'boolean':
      return 'boolean'
    case 'undefined':
      return 'string'
    default:
      return 'json'
  }
}

function readOptions(raw: unknown): ArgOption[] | undefined {
  if (!Array.isArray(raw)) return undefined
  const options: ArgOption[] = []
  for (const item of raw.slice(0, MAX_OPTIONS)) {
    if (typeof item === 'string' || typeof item === 'number' || typeof item === 'boolean') {
      options.push({ value: item, label: String(item) })
    } else if (isPlainObject(item)) {
      const value = item.value
      if (typeof value !== 'string' && typeof value !== 'number' && typeof value !== 'boolean') continue
      options.push({ value, label: text(item.label) ?? String(value) })
    }
  }
  return options.length ? options : undefined
}

/**
 * The fields to show, in the order of `args` (declared-only keys follow). Declarations that make no sense
 * (unknown type, `select` without choices, wrong value types) are ignored and the field falls back to
 * what its default value suggests. Hidden and reserved keys are left out.
 */
export function buildArgFields(defaults: Record<string, unknown>, schema: Record<string, unknown>): ArgField[] {
  const keys = [...Object.keys(defaults)]
  for (const key of Object.keys(schema)) if (!(key in defaults)) keys.push(key)

  const fields: ArgField[] = []
  for (const key of keys) {
    if (RESERVED_ARGS.has(key)) continue
    const declared = isPlainObject(schema[key]) ? schema[key] : {}
    if (declared.hidden === true) continue

    const options = readOptions(declared.options)
    const wanted = typeof declared.type === 'string' && FIELD_TYPES.has(declared.type) ? (declared.type as ArgFieldType) : undefined
    let type: ArgFieldType = wanted ?? (options ? 'select' : inferType(defaults[key]))
    if (type === 'select' && !options) type = inferType(defaults[key])

    const field: ArgField = { key, type, label: text(declared.label) ?? key }
    if (key in defaults) field.default = defaults[key]
    const description = text(declared.description)
    if (description) field.description = description
    const group = text(declared.group)
    if (group) field.group = group
    const placeholder = text(declared.placeholder)
    if (placeholder) field.placeholder = placeholder
    if (type === 'number' || type === 'integer') {
      const min = finite(declared.min)
      const max = finite(declared.max)
      if (min !== undefined) field.min = min
      if (max !== undefined) field.max = max
    }
    if (type === 'select') field.options = options
    fields.push(field)
  }
  return fields
}

/** The fields grouped by their `group`, in order of first appearance; fields without one share the first, nameless group. */
export function groupArgFields(fields: ArgField[]): { name: string; fields: ArgField[] }[] {
  const groups: { name: string; fields: ArgField[] }[] = []
  for (const field of fields) {
    const name = field.group ?? ''
    let group = groups.find((g) => g.name === name)
    if (!group) {
      group = { name, fields: [] }
      groups.push(group)
    }
    group.fields.push(field)
  }
  // the nameless group leads
  return groups.sort((a, b) => Number(b.name === '') - Number(a.name === ''))
}

export type ArgErrorCode = 'notNumber' | 'notInteger' | 'min' | 'max' | 'invalidJson'

export interface ArgError {
  code: ArgErrorCode
  /** the limit that was broken, for `min` and `max` */
  limit?: number
}

export type CoerceResult = { ok: true; unset: false; value: unknown } | { ok: true; unset: true } | { ok: false; error: ArgError }

/**
 * Turns what was typed into the field into an argument value. An empty number or JSON box means
 * "not overridden"; text fields keep what was typed, empty or not.
 */
export function coerceValue(field: ArgField, raw: string): CoerceResult {
  switch (field.type) {
    case 'number':
    case 'integer': {
      if (raw.trim() === '') return { ok: true, unset: true }
      const value = Number(raw.trim())
      if (!Number.isFinite(value)) return { ok: false, error: { code: 'notNumber' } }
      if (field.type === 'integer' && !Number.isInteger(value)) return { ok: false, error: { code: 'notInteger' } }
      if (field.min !== undefined && value < field.min) return { ok: false, error: { code: 'min', limit: field.min } }
      if (field.max !== undefined && value > field.max) return { ok: false, error: { code: 'max', limit: field.max } }
      return { ok: true, unset: false, value }
    }
    case 'json': {
      if (raw.trim() === '') return { ok: true, unset: true }
      try {
        return { ok: true, unset: false, value: JSON.parse(raw) as unknown }
      } catch {
        return { ok: false, error: { code: 'invalidJson' } }
      }
    }
    default:
      return { ok: true, unset: false, value: raw }
  }
}

/** The text a field shows for a stored value. */
export function formatValue(field: ArgField, value: unknown): string {
  if (value === undefined) return ''
  if (field.type === 'json') return JSON.stringify(value)
  return typeof value === 'string' ? value : String(value)
}

/** The index of the option that holds `value`, or -1. */
export function optionIndex(field: ArgField, value: unknown): number {
  return field.options?.findIndex((o) => o.value === value) ?? -1
}

/** Parses the arguments text of a task; null when it is no JSON object. */
export function parseArgsText(textValue: string): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(textValue.trim() === '' ? '{}' : textValue)
    return isPlainObject(value) ? value : null
  } catch {
    return null
  }
}

/** The keys of the arguments that no field shows (and the form leaves alone). */
export function undeclaredKeys(args: Record<string, unknown>, fields: ArgField[]): string[] {
  const known = new Set(fields.map((f) => f.key))
  return Object.keys(args).filter((key) => !known.has(key))
}
