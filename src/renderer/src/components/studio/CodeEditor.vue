<script setup lang="ts">
import * as monaco from 'monaco-editor'
import { onMounted, onUnmounted, ref, watch } from 'vue'
import { applyTheme, editorOptions, languageOf, readProblems, THEME_NAME } from '@/components/studio/monacoSetup'
import type { ScriptProblem } from '@/stores/scripts'

const props = defineProps<{
  path: string
  initial: string
  jump: { line: number; col: number; token: number } | null
  /** the id of the tab this editor shows, to recognize edits meant for it */
  tabId?: string
  /** a change of the text from outside (the assistant); applied as an undoable edit */
  external?: { id: string; text: string; token: number } | null
}>()
const emit = defineEmits<{
  change: [text: string]
  selection: [value: { text: string; startLine: number; endLine: number } | null]
  cursor: [pos: { line: number; col: number }]
  diagnostics: [items: ScriptProblem[]]
  save: []
}>()

const host = ref<HTMLElement | null>(null)
let editor: monaco.editor.IStandaloneCodeEditor | null = null
let model: monaco.editor.ITextModel | null = null
let observer: MutationObserver | null = null
const subscriptions: monaco.IDisposable[] = []
let disposing = false
let modelSeq = 0

/** Theme and font are set on the document root, and a theme preview changes them without touching the store. */
function refreshAppearance(): void {
  if (!editor) return
  applyTheme()
  editor.updateOptions(editorOptions())
}

onMounted(() => {
  if (!host.value) return
  // a unique URI per editor, so models of closed tabs never clash with the next one
  const uri = monaco.Uri.from({
    scheme: 'inmemory',
    authority: 'scrctl',
    path: `/${++modelSeq}/${props.path.replace(/^\/+/, '')}`
  })
  model = monaco.editor.createModel(props.initial, languageOf(props.path), uri)
  applyTheme()
  editor = monaco.editor.create(host.value, {
    ...editorOptions(),
    model,
    theme: THEME_NAME
  })

  const current = model
  const active = editor
  subscriptions.push(
    active.onDidChangeModelContent(() => emit('change', active.getValue())),
    active.onDidChangeCursorPosition((event) =>
      emit('cursor', { line: event.position.lineNumber, col: event.position.column })
    ),
    active.onDidChangeCursorSelection((event) => {
      const range = event.selection
      if (range.isEmpty()) return emit('selection', null)
      const text = current.getValueInRange(range)
      emit('selection', { text: text.length > 8000 ? text.slice(0, 8000) : text, startLine: range.startLineNumber, endLine: range.endLineNumber })
    }),
    // diagnostics arrive asynchronously from the language workers, one update per batch of markers
    monaco.editor.onDidChangeMarkers((uris) => {
      if (disposing) return
      if (uris.some((item) => item.toString() === current.uri.toString())) emit('diagnostics', readProblems(current))
    })
  )
  // Ctrl/Cmd+S inside the editor; the window-level handler in ScriptStudioView covers the rest of the studio
  active.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, () => emit('save'))

  const position = active.getPosition() ?? { lineNumber: 1, column: 1 }
  emit('cursor', { line: position.lineNumber, col: position.column })
  emit('selection', null)
  // clears the problems of the previously open file; the workers report this file's markers later
  emit('diagnostics', readProblems(current))
  active.focus()

  observer = new MutationObserver(refreshAppearance)
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class', 'style'] })
})

watch(
  () => props.jump?.token,
  () => {
    const jump = props.jump
    if (!editor || !model || !jump) return
    const position = model.validatePosition({ lineNumber: jump.line, column: Math.max(jump.col, 1) })
    editor.setPosition(position)
    editor.revealPositionInCenterIfOutsideViewport(position)
    editor.focus()
  }
)

watch(
  () => props.external?.token,
  () => {
    const external = props.external
    if (!editor || !model || !external || external.id !== props.tabId) return
    if (editor.getValue() === external.text) return
    editor.pushUndoStop()
    editor.executeEdits('assistant', [{ range: model.getFullModelRange(), text: external.text }])
    editor.pushUndoStop()
  }
)

onUnmounted(() => {
  disposing = true
  observer?.disconnect()
  observer = null
  for (const subscription of subscriptions) subscription.dispose()
  subscriptions.length = 0
  editor?.dispose()
  model?.dispose()
  editor = null
  model = null
})
</script>

<template>
  <div ref="host" class="h-full min-h-0 overflow-hidden"></div>
</template>
