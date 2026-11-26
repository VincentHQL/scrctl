<script setup lang="ts">
import { EditorState } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { onMounted, onUnmounted, ref, watch } from 'vue'
import { studioExtensions } from './editorTheme'
import type { ScriptProblem } from '@/stores/scripts'

const props = defineProps<{
  path: string
  initial: string
  jump: { line: number; col: number; token: number } | null
}>()
const emit = defineEmits<{
  change: [text: string]
  cursor: [pos: { line: number; col: number }]
  diagnostics: [items: ScriptProblem[]]
  save: []
}>()

const host = ref<HTMLElement | null>(null)
let view: EditorView | null = null

onMounted(() => {
  if (!host.value) return
  view = new EditorView({
    parent: host.value,
    state: EditorState.create({
      doc: props.initial,
      extensions: studioExtensions(props.path, {
        onChange: (text) => emit('change', text),
        onCursor: (pos) => emit('cursor', pos),
        onDiagnostics: (items) => emit('diagnostics', items),
        onSave: () => emit('save')
      })
    })
  })
  view.focus()
  const head = view.state.selection.main.head
  const line = view.state.doc.lineAt(head)
  emit('cursor', { line: line.number, col: head - line.from + 1 })
})

watch(
  () => props.jump?.token,
  () => {
    const jump = props.jump
    if (!view || !jump) return
    const lineNo = Math.min(Math.max(jump.line, 1), view.state.doc.lines)
    const line = view.state.doc.line(lineNo)
    const pos = Math.min(line.from + Math.max(jump.col, 1) - 1, line.to)
    view.dispatch({ selection: { anchor: pos }, scrollIntoView: true })
    view.focus()
  }
)

onUnmounted(() => {
  view?.destroy()
  view = null
})
</script>

<template>
  <div ref="host" class="h-full min-h-0 overflow-hidden"></div>
</template>
