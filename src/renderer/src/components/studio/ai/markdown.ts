/** A tiny Markdown reader for the chat: fenced code blocks and `inline code`, everything else stays plain text. */

export type Block = { type: 'text'; text: string } | { type: 'code'; lang: string; code: string; open: boolean }

/**
 * Splits a message at its ``` fences. A fence that is not closed yet (the answer is still streaming)
 * gives a code block with `open: true`.
 */
export function splitBlocks(text: string): Block[] {
  const blocks: Block[] = []
  const lines = text.split('\n')
  let buffer: string[] = []
  let code: string[] | null = null
  let lang = ''
  const flushText = (): void => {
    const joined = buffer.join('\n').replace(/^\n+|\n+$/g, '')
    if (joined) blocks.push({ type: 'text', text: joined })
    buffer = []
  }
  for (const line of lines) {
    const fence = /^\s*```\s*([\w+-]*)\s*$/.exec(line)
    if (code === null) {
      if (fence) {
        flushText()
        code = []
        lang = fence[1].toLowerCase()
      } else {
        buffer.push(line)
      }
    } else if (/^\s*```\s*$/.test(line)) {
      blocks.push({ type: 'code', lang, code: code.join('\n'), open: false })
      code = null
    } else {
      code.push(line)
    }
  }
  if (code !== null) blocks.push({ type: 'code', lang, code: code.join('\n'), open: true })
  else flushText()
  return blocks
}

export type Inline = { code: boolean; text: string }

/** Splits a line of text at `backticks`. An odd, unclosed backtick stays plain. */
export function inlineParts(text: string): Inline[] {
  const parts: Inline[] = []
  let rest = text
  while (rest) {
    const start = rest.indexOf('`')
    if (start < 0) break
    const end = rest.indexOf('`', start + 1)
    if (end < 0) break
    if (start > 0) parts.push({ code: false, text: rest.slice(0, start) })
    if (end > start + 1) parts.push({ code: true, text: rest.slice(start + 1, end) })
    rest = rest.slice(end + 1)
  }
  if (rest) parts.push({ code: false, text: rest })
  return parts
}

/** Languages whose code block can be applied as a script file. */
export function isApplicable(lang: string): boolean {
  return ['js', 'javascript', 'json', 'yaml', 'yml'].includes(lang)
}
