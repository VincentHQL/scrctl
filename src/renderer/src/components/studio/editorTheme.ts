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
import { t } from '@/i18n'
import type { ScriptProblem } from '@/stores/scripts'

// colours and the font size come from CSS variables, so the editor follows the theme and the settings
const studioTheme = EditorView.theme({
  '&': {
    height: '100%',
    backgroundColor: 'var(--ed-bg)',
    color: 'var(--ed-fg)',
    fontSize: 'var(--editor-font-size, 12px)'
  },
  '.cm-scroller': {
    fontFamily: 'var(--editor-font-family, "JetBrains Mono", ui-monospace, monospace)',
    lineHeight: '1.65'
  },
  '.cm-content': { padding: '8px 0', caretColor: 'var(--ed-caret)' },
  '.cm-gutters': {
    backgroundColor: 'var(--ed-bg)',
    color: 'var(--ed-gutter)',
    borderRight: '1px solid var(--ed-line)'
  },
  '.cm-activeLineGutter': { backgroundColor: 'var(--ed-line)', color: 'var(--ed-gutter-active)' },
  '.cm-activeLine': { backgroundColor: 'var(--ed-line)' },
  '&.cm-focused .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection': {
    backgroundColor: 'var(--ed-selection)'
  },
  '.cm-cursor': { borderLeftColor: 'var(--ed-caret)' },
  '.cm-matchingBracket': {
    backgroundColor: 'var(--ed-selection)',
    outline: '1px solid color-mix(in srgb, var(--ed-gutter-active) 45%, transparent)'
  },
  '.cm-foldPlaceholder': {
    backgroundColor: 'var(--ed-line)',
    borderColor: 'var(--ed-line)',
    color: 'var(--ed-operator)'
  }
})

const studioHighlight = HighlightStyle.define([
  { tag: tags.keyword, color: 'var(--ed-keyword)' },
  { tag: [tags.string, tags.special(tags.string)], color: 'var(--ed-string)' },
  { tag: [tags.comment, tags.lineComment, tags.blockComment], color: 'var(--ed-comment)', fontStyle: 'italic' },
  { tag: [tags.number, tags.bool, tags.null], color: 'var(--ed-number)' },
  {
    tag: [tags.function(tags.variableName), tags.function(tags.propertyName), tags.definition(tags.function(tags.variableName))],
    color: 'var(--ed-function)'
  },
  { tag: [tags.propertyName, tags.attributeName], color: 'var(--ed-property)' },
  { tag: [tags.operator, tags.punctuation, tags.bracket], color: 'var(--ed-operator)' },
  { tag: tags.variableName, color: 'var(--ed-variable)' }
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
        message: t('studio.syntaxError')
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
