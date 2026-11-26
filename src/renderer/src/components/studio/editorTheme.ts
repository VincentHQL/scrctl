import { closeBrackets, closeBracketsKeymap } from '@codemirror/autocomplete'
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands'
import { javascript } from '@codemirror/lang-javascript'
import { json, jsonParseLinter } from '@codemirror/lang-json'
import { yaml } from '@codemirror/lang-yaml'
import {
  bracketMatching,
  foldGutter,
  foldKeymap,
  HighlightStyle,
  indentOnInput,
  indentUnit,
  syntaxHighlighting,
  syntaxTree
} from '@codemirror/language'
import { forEachDiagnostic, lintGutter, linter, type Diagnostic } from '@codemirror/lint'
import { highlightSelectionMatches, searchKeymap } from '@codemirror/search'
import { EditorState, type Extension } from '@codemirror/state'
import {
  EditorView,
  drawSelection,
  highlightActiveLine,
  highlightActiveLineGutter,
  keymap,
  lineNumbers
} from '@codemirror/view'
import { tags } from '@lezer/highlight'
import type { ScriptProblem } from '@/stores/scripts'

const studioTheme = EditorView.theme(
  {
    '&': {
      height: '100%',
      backgroundColor: '#0b0f1a',
      color: '#e2e8f0',
      fontSize: '12px'
    },
    '.cm-scroller': {
      fontFamily: '"JetBrains Mono", ui-monospace, monospace',
      lineHeight: '1.65'
    },
    '.cm-content': { padding: '8px 0', caretColor: '#93c5fd' },
    '.cm-gutters': {
      backgroundColor: '#0b0f1a',
      color: '#64748b',
      borderRight: '1px solid rgba(255,255,255,0.05)'
    },
    '.cm-activeLineGutter': { backgroundColor: 'rgba(255,255,255,0.05)', color: '#93c5fd' },
    '.cm-activeLine': { backgroundColor: 'rgba(255,255,255,0.04)' },
    '&.cm-focused .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection': {
      backgroundColor: 'rgba(30, 64, 175, 0.35)'
    },
    '.cm-cursor': { borderLeftColor: '#93c5fd' },
    '.cm-matchingBracket': {
      backgroundColor: 'rgba(30, 64, 175, 0.35)',
      outline: '1px solid rgba(147, 197, 253, 0.45)'
    },
    '.cm-foldPlaceholder': {
      backgroundColor: 'rgba(255,255,255,0.06)',
      borderColor: 'rgba(255,255,255,0.1)',
      color: '#94a3b8'
    }
  },
  { dark: true }
)

const studioHighlight = HighlightStyle.define([
  { tag: tags.keyword, color: '#60a5fa' },
  { tag: [tags.string, tags.special(tags.string)], color: '#10b981' },
  { tag: [tags.comment, tags.lineComment, tags.blockComment], color: '#64748b', fontStyle: 'italic' },
  { tag: [tags.number, tags.bool, tags.null], color: '#fbbf24' },
  {
    tag: [tags.function(tags.variableName), tags.function(tags.propertyName), tags.definition(tags.function(tags.variableName))],
    color: '#93c5fd'
  },
  { tag: [tags.propertyName, tags.attributeName], color: '#cbd5e1' },
  { tag: [tags.operator, tags.punctuation, tags.bracket], color: '#94a3b8' },
  { tag: tags.variableName, color: '#e2e8f0' }
])

const syntaxErrors = linter((view) => {
  const found: Diagnostic[] = []
  syntaxTree(view.state).iterate({
    enter(node) {
      if (!node.type.isError) return
      found.push({
        from: node.from,
        to: Math.max(node.to, node.from + 1),
        severity: 'error',
        message: '语法错误'
      })
    }
  })
  return found
})

function languageOf(path: string): Extension {
  if (path.endsWith('.json')) return [json(), linter(jsonParseLinter())]
  if (path.endsWith('.yaml') || path.endsWith('.yml')) return [yaml(), syntaxErrors]
  if (path.endsWith('.js')) return [javascript(), syntaxErrors]
  return []
}

export function readProblems(state: EditorState): ScriptProblem[] {
  const items: ScriptProblem[] = []
  forEachDiagnostic(state, (diagnostic, from) => {
    const line = state.doc.lineAt(Math.min(from, state.doc.length))
    items.push({
      line: line.number,
      col: from - line.from + 1,
      severity: diagnostic.severity,
      message: diagnostic.message
    })
  })
  return items
}

export interface EditorHooks {
  onChange(text: string): void
  onCursor(pos: { line: number; col: number }): void
  onDiagnostics(items: ScriptProblem[]): void
  onSave(): void
}

export function studioExtensions(path: string, hooks: EditorHooks): Extension {
  return [
    lineNumbers(),
    highlightActiveLineGutter(),
    highlightActiveLine(),
    drawSelection(),
    foldGutter(),
    indentOnInput(),
    bracketMatching(),
    closeBrackets(),
    history(),
    lintGutter(),
    highlightSelectionMatches(),
    indentUnit.of('  '),
    EditorState.tabSize.of(2),
    keymap.of([
      { key: 'Mod-s', run: () => (hooks.onSave(), true) },
      ...closeBracketsKeymap,
      ...defaultKeymap,
      ...historyKeymap,
      ...foldKeymap,
      ...searchKeymap,
      indentWithTab
    ]),
    languageOf(path),
    syntaxHighlighting(studioHighlight),
    studioTheme,
    EditorView.updateListener.of((update) => {
      if (update.docChanged) hooks.onChange(update.state.doc.toString())
      if (update.docChanged || update.selectionSet) {
        const head = update.state.selection.main.head
        const line = update.state.doc.lineAt(head)
        hooks.onCursor({ line: line.number, col: head - line.from + 1 })
      }
      if (update.docChanged || update.transactions.some((transaction) => transaction.effects.length > 0)) {
        hooks.onDiagnostics(readProblems(update.state))
      }
    })
  ]
}
