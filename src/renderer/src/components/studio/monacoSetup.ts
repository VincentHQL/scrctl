import * as monaco from 'monaco-editor'
import EditorWorker from 'monaco-editor/editor/editor.worker.js?worker'
import JsonWorker from 'monaco-editor/language/json/json.worker.js?worker'
import TsWorker from 'monaco-editor/language/typescript/ts.worker.js?worker'
import type { ScriptProblem } from '@/stores/scripts'

// Monaco runs its language services in web workers. Vite bundles them as local files, so the CSP needs no extra source.
const environment = self as unknown as { MonacoEnvironment?: monaco.Environment }
environment.MonacoEnvironment = {
  getWorker(_workerId, label) {
    if (label === 'json') return new JsonWorker()
    if (label === 'typescript' || label === 'javascript') return new TsWorker()
    return new EditorWorker()
  }
}

// Scripts run on the Rhino engine of jsrunner. Only the syntax is checked here: semantic checks would flag the
// device globals (images, ocr, ...) that the editor does not know about.
monaco.typescript.javascriptDefaults.setDiagnosticsOptions({ noSemanticValidation: true, noSyntaxValidation: false })
monaco.typescript.javascriptDefaults.setCompilerOptions({
  allowNonTsExtensions: true,
  target: monaco.typescript.ScriptTarget.ES2020
})

export const THEME_NAME = 'scrctl'

export function languageOf(path: string): string {
  if (path.endsWith('.js')) return 'javascript'
  if (path.endsWith('.json')) return 'json'
  if (path.endsWith('.yaml') || path.endsWith('.yml')) return 'yaml'
  return 'plaintext'
}

const SEVERITY: Partial<Record<monaco.MarkerSeverity, ScriptProblem['severity']>> = {
  [monaco.MarkerSeverity.Error]: 'error',
  [monaco.MarkerSeverity.Warning]: 'warning',
  [monaco.MarkerSeverity.Info]: 'info',
  [monaco.MarkerSeverity.Hint]: 'hint'
}

export function readProblems(model: monaco.editor.ITextModel): ScriptProblem[] {
  return monaco.editor
    .getModelMarkers({ resource: model.uri })
    .map((marker) => ({
      line: marker.startLineNumber,
      col: marker.startColumn,
      severity: SEVERITY[marker.severity] ?? 'info',
      message: marker.message
    }))
    .sort((a, b) => a.line - b.line || a.col - b.col)
}

const probe = document.createElement('canvas').getContext('2d')

/** Monaco takes colours as hex only, so CSS values (including rgba) are normalised through a canvas. */
function hex(value: string): string {
  if (!probe) return '#000000'
  probe.fillStyle = '#000000'
  probe.fillStyle = value
  const normalised = String(probe.fillStyle)
  const rgba = normalised.match(/^rgba?\(([^)]+)\)$/)
  if (!rgba) return normalised
  const [r, g, b, a = 1] = rgba[1].split(',').map((part) => parseFloat(part))
  const alpha = a < 1 ? Math.round(a * 255).toString(16).padStart(2, '0') : ''
  return `#${[r, g, b].map((channel) => Math.round(channel).toString(16).padStart(2, '0')).join('')}${alpha}`
}

function variable(name: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim()
}

function isLightTheme(): boolean {
  return document.documentElement.classList.contains('theme-light')
}

/** Reads the colours from the `--ed-*` variables in main.css, so the editor follows the app theme. */
function themeData(): monaco.editor.IStandaloneThemeData {
  const c = (name: string) => hex(variable(`--ed-${name}`))
  const keyword = c('keyword')
  const string = c('string')
  const comment = c('comment')
  const number = c('number')
  const fn = c('function')
  const property = c('property')
  const operator = c('operator')
  const variableColour = c('variable')
  const background = c('bg')
  const gutterActive = c('gutter-active')
  const line = c('line')
  return {
    base: isLightTheme() ? 'vs' : 'vs-dark',
    inherit: true,
    rules: [
      { token: 'keyword', foreground: keyword.slice(1) },
      { token: 'string', foreground: string.slice(1) },
      { token: 'string.key', foreground: property.slice(1) },
      { token: 'regexp', foreground: string.slice(1) },
      { token: 'comment', foreground: comment.slice(1), fontStyle: 'italic' },
      { token: 'number', foreground: number.slice(1) },
      { token: 'type', foreground: fn.slice(1) },
      { token: 'delimiter', foreground: operator.slice(1) },
      { token: 'key', foreground: property.slice(1) },
      { token: 'identifier', foreground: variableColour.slice(1) }
    ],
    colors: {
      'editor.background': background,
      'editor.foreground': c('fg'),
      'editorGutter.background': background,
      'editorLineNumber.foreground': c('gutter'),
      'editorLineNumber.activeForeground': gutterActive,
      'editorCursor.foreground': c('caret'),
      'editor.lineHighlightBackground': line,
      'editor.lineHighlightBorder': '#00000000',
      'editor.selectionBackground': c('selection'),
      'editor.inactiveSelectionBackground': c('selection'),
      'editor.selectionHighlightBackground': c('selection'),
      'editor.wordHighlightBackground': c('selection'),
      'editorBracketMatch.background': c('selection'),
      'editorBracketMatch.border': gutterActive,
      'editorIndentGuide.background1': line,
      'editorOverviewRuler.border': '#00000000',
      'editorWidget.background': background,
      'editorWidget.border': c('gutter'),
      'editorSuggestWidget.background': background,
      'editorSuggestWidget.border': c('gutter'),
      'editorSuggestWidget.selectedBackground': c('selection')
    }
  }
}

let lastSignature = ''

/** Pushes the current `--ed-*` colours to Monaco. Calls with unchanged colours are cheap. */
export function applyTheme(): void {
  const data = themeData()
  const signature = JSON.stringify(data)
  if (signature === lastSignature) return
  lastSignature = signature
  monaco.editor.defineTheme(THEME_NAME, data)
  monaco.editor.setTheme(THEME_NAME)
}

/** Font and layout options, read from the appearance settings in the document root. */
export function editorOptions(): monaco.editor.IStandaloneEditorConstructionOptions {
  const size = parseFloat(variable('--editor-font-size')) || 12
  return {
    fontFamily: variable('--editor-font-family') || 'monospace',
    fontSize: size,
    lineHeight: Math.round(size * 1.65),
    automaticLayout: true,
    minimap: { enabled: false },
    scrollBeyondLastLine: false,
    wordWrap: 'off',
    tabSize: 2,
    insertSpaces: true,
    detectIndentation: false,
    padding: { top: 8, bottom: 8 },
    glyphMargin: false,
    folding: true,
    renderWhitespace: 'none',
    bracketPairColorization: { enabled: true },
    // scripts are written in Chinese, so full-width punctuation must not be flagged as ambiguous
    unicodeHighlight: {
      ambiguousCharacters: false,
      invisibleCharacters: true,
      nonBasicASCII: false,
      includeComments: false,
      includeStrings: false
    }
  }
}
