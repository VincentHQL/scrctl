/** Renders the engine API Markdown for the studio Docs panel. Content is a bundled local file, not user input. */

import { Marked } from 'marked'

/** Stable DOM id for a `##` section name (also used by the TOC). */
export function sectionId(name: string): string {
  return `api-${name
    .toLowerCase()
    .replace(/[^a-z0-9\u4e00-\u9fff]+/g, '-')
    .replace(/^-|-$/g, '')}`
}

function plainFromTokens(tokens: { type: string; text?: string }[]): string {
  return tokens.map((token) => (token.type === 'text' || token.type === 'codespan' ? (token.text ?? '') : '')).join('')
}

const docsMarked = new Marked()
docsMarked.use({
  renderer: {
    heading({ tokens, depth }) {
      const text = this.parser.parseInline(tokens)
      const id = depth === 2 ? ` id="${sectionId(plainFromTokens(tokens))}"` : ''
      return `<h${depth}${id}>${text}</h${depth}>\n`
    },
    // Keep the panel self-contained: no in-app navigation from doc links.
    link({ tokens, href }) {
      const text = this.parser.parseInline(tokens)
      const tip = href ? ` title="${escapeAttr(href)}"` : ''
      return `<span class="docs-md-link"${tip}>${text}</span>`
    }
  }
})

function escapeAttr(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;')
}

/** HTML for the Docs panel body. */
export function renderDocsMarkdown(markdown: string): string {
  if (!markdown.trim()) return ''
  return docsMarked.parse(markdown, { async: false }) as string
}
