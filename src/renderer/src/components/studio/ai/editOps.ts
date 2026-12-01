/** Pure helpers of the assistant tools: path checks, text edits, search. No Vue, no window, so they are easy to test. */

/** Same rule as the main process uses for project names. */
export const PROJECT_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,80}$/
export const SCRIPT_EXTENSIONS = ['.js', '.json', '.yaml', '.yml', '.txt']
export const MAX_FILE_BYTES = 512 * 1024
/** Longest tool result handed back to the model, in characters. */
export const MAX_RESULT_CHARS = 60_000

export type Checked<T> = { ok: true; value: T } | { ok: false; error: string }

/** `a\b//c/` becomes `a/b/c`; a leading `./` goes. */
export function normalizePath(path: string): string {
  return path
    .trim()
    .replaceAll('\\', '/')
    .replace(/^(\.\/)+/, '')
    .replace(/\/{2,}/g, '/')
    .replace(/\/+$/, '')
}

export function checkProject(name: unknown): Checked<string> {
  if (typeof name !== 'string' || !PROJECT_PATTERN.test(name)) {
    return { ok: false, error: 'project must be a project name such as "my-script" (letters, digits, dot, dash, underscore)' }
  }
  return { ok: true, value: name }
}

/** A path inside a project: relative, no `..`, no hidden parts. With `file`, the extension has to be one the library allows. */
export function checkPath(path: unknown, file: boolean): Checked<string> {
  if (typeof path !== 'string' || !path.trim()) return { ok: false, error: 'path is required' }
  const normalized = normalizePath(path)
  if (!normalized || normalized.startsWith('/') || /^[A-Za-z]:/.test(normalized)) {
    return { ok: false, error: 'path must be relative to the project, like "src/main.js"' }
  }
  const parts = normalized.split('/')
  if (parts.some((part) => part === '..' || part === '.' || part.startsWith('.'))) {
    return { ok: false, error: 'path must not contain ".." or hidden (dot) names' }
  }
  if (parts.length > 8) return { ok: false, error: 'path is nested too deep (at most 8 levels)' }
  if (file) {
    const name = parts[parts.length - 1]
    const dot = name.lastIndexOf('.')
    const extension = dot > 0 ? name.slice(dot).toLowerCase() : ''
    if (!SCRIPT_EXTENSIONS.includes(extension)) {
      return { ok: false, error: `only ${SCRIPT_EXTENSIONS.join(', ')} files can be created or edited` }
    }
  }
  return { ok: true, value: normalized }
}

export type EditResult = { ok: true; text: string; count: number } | { ok: false; error: string }

/** Replaces `oldString` by `newString`: exactly one place, unless `replaceAll`. */
export function applyEdit(content: string, oldString: string, newString: string, replaceAll = false): EditResult {
  if (!oldString) return { ok: false, error: 'old_string is empty; use write_file to write a whole file' }
  if (oldString === newString) return { ok: false, error: 'old_string and new_string are the same' }
  const parts = content.split(oldString)
  const count = parts.length - 1
  if (count === 0) {
    return { ok: false, error: 'old_string was not found. It must match the file exactly, including spaces, tabs and line breaks. Read the file again.' }
  }
  if (count > 1 && !replaceAll) {
    return { ok: false, error: `old_string matches ${count} places. Add more surrounding lines to make it unique, or set replace_all.` }
  }
  return { ok: true, text: parts.join(newString), count }
}

/** Cuts a long text and says so. */
export function truncateText(text: string, max = MAX_RESULT_CHARS): string {
  if (text.length <= max) return text
  return `${text.slice(0, max)}\n... [truncated, ${text.length - max} more characters]`
}

/** Lines `start`..`end` (1 based, inclusive) of a text. */
export function sliceLines(text: string, start?: number, end?: number): { text: string; startLine: number; endLine: number; totalLines: number } {
  const lines = text.split('\n')
  const total = lines.length
  const from = Math.min(Math.max(Math.floor(start ?? 1), 1), total)
  const to = Math.min(Math.max(Math.floor(end ?? total), from), total)
  return { text: lines.slice(from - 1, to).join('\n'), startLine: from, endLine: to, totalLines: total }
}

export interface SearchOptions {
  regex?: boolean
  caseSensitive?: boolean
}

/** The matching lines of a text, or an error for an invalid regular expression. */
export function searchLines(text: string, query: string, options: SearchOptions = {}): Checked<{ line: number; text: string }[]> {
  if (!query) return { ok: false, error: 'query is empty' }
  let test: (line: string) => boolean
  if (options.regex) {
    let pattern: RegExp
    try {
      pattern = new RegExp(query, options.caseSensitive ? '' : 'i')
    } catch (error) {
      return { ok: false, error: `invalid regular expression: ${error instanceof Error ? error.message : String(error)}` }
    }
    test = (line) => pattern.test(line)
  } else {
    const needle = options.caseSensitive ? query : query.toLowerCase()
    test = (line) => (options.caseSensitive ? line : line.toLowerCase()).includes(needle)
  }
  const found: { line: number; text: string }[] = []
  text.split('\n').forEach((line, index) => {
    if (test(line)) found.push({ line: index + 1, text: line.length > 240 ? `${line.slice(0, 240)}...` : line })
  })
  return { ok: true, value: found }
}

/** How many lines a change adds and removes, by trimming the common start and end. */
export function diffStats(before: string, after: string): { added: number; removed: number } {
  if (before === after) return { added: 0, removed: 0 }
  const a = before === '' ? [] : before.split('\n')
  const b = after === '' ? [] : after.split('\n')
  let start = 0
  while (start < a.length && start < b.length && a[start] === b[start]) start++
  let endA = a.length
  let endB = b.length
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA--
    endB--
  }
  return { added: endB - start, removed: endA - start }
}

interface ChatLike {
  role: string
  content?: string | null
  tool_calls?: unknown
}

const OMITTED = '[old tool result omitted to save space]'

/**
 * Keeps a conversation within `budget` characters by blanking the oldest tool results (file contents, logs).
 * The last `keep` messages and every message structure stay as they are, so the API still sees valid tool calls.
 */
export function compactMessages<T extends ChatLike>(messages: T[], budget = 300_000, keep = 8): T[] {
  const size = (message: T): number => (message.content ?? '').length
  let total = messages.reduce((sum, message) => sum + size(message), 0)
  if (total <= budget) return messages
  const out = messages.map((message) => ({ ...message }))
  for (let index = 0; index < out.length - keep && total > budget; index++) {
    const message = out[index]
    if (message.role !== 'tool' || size(message) <= OMITTED.length) continue
    total -= size(message) - OMITTED.length
    message.content = OMITTED
  }
  return out
}

/** Parses the JSON arguments of a tool call; an empty string means no arguments. */
export function parseArgs(raw: string): Checked<Record<string, unknown>> {
  if (!raw.trim()) return { ok: true, value: {} }
  try {
    const parsed: unknown = JSON.parse(raw)
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return { ok: true, value: parsed as Record<string, unknown> }
    return { ok: false, error: 'arguments must be a JSON object' }
  } catch {
    return { ok: false, error: 'arguments are not valid JSON' }
  }
}

/** A short one line description of the arguments, for the tool card. */
export function summarizeArgs(args: Record<string, unknown>): string {
  const parts: string[] = []
  for (const key of ['project', 'path', 'from', 'to', 'entry', 'query', 'name', 'section']) {
    const value = args[key]
    if (typeof value === 'string' && value) parts.push(value.length > 60 ? `${value.slice(0, 57)}...` : value)
  }
  return parts.join(' ')
}
