/** The jsrunner API reference is one Markdown file; its `## name` headings are the sections the assistant can ask for. */

export interface ApiSection {
  name: string
  body: string
}

/** Splits the reference at its `## ` headings. The text before the first heading is dropped. */
export function apiSections(markdown: string): ApiSection[] {
  const sections: ApiSection[] = []
  let current: ApiSection | null = null
  for (const line of markdown.split('\n')) {
    const heading = /^##\s+(.+?)\s*$/.exec(line)
    if (heading) {
      current = { name: heading[1], body: '' }
      sections.push(current)
    } else if (current) {
      current.body += `${line}\n`
    }
  }
  return sections.map((section) => ({ name: section.name, body: section.body.trim() }))
}

/**
 * Without `section`: the list of the section names. With it: that section, matched by name or by the
 * first word it starts with (so `images` finds `images and screen capture`). Unknown names give the list in an error.
 */
export function readApiDoc(markdown: string, section?: string): { ok: boolean; content: string } {
  const sections = apiSections(markdown)
  const names = sections.map((item) => item.name)
  if (!section?.trim()) return { ok: true, content: `Sections: ${names.join(' | ')}` }
  const wanted = section.trim().toLowerCase()
  const hit =
    sections.find((item) => item.name.toLowerCase() === wanted) ??
    sections.find((item) => item.name.toLowerCase().split(/[\s,]+/).includes(wanted)) ??
    sections.find((item) => item.name.toLowerCase().startsWith(wanted))
  if (!hit) return { ok: false, content: `Unknown section "${section}". Sections: ${names.join(' | ')}` }
  return { ok: true, content: `## ${hit.name}\n${hit.body}` }
}

/** Full document, or only the sections whose name/body match `query` (for the Docs panel filter). */
export function docsMarkdownSource(markdown: string, query = ''): string {
  const q = query.trim().toLowerCase()
  if (!q) return markdown
  const matched = apiSections(markdown).filter(
    (section) => section.name.toLowerCase().includes(q) || section.body.toLowerCase().includes(q)
  )
  if (!matched.length) return ''
  return matched.map((section) => `## ${section.name}\n\n${section.body}`).join('\n\n')
}
