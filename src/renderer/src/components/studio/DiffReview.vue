<script setup lang="ts">
import * as monaco from 'monaco-editor'
import { onMounted, onUnmounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import type { Proposal } from '@/components/studio/ai/aiTools'
import { applyTheme, editorOptions, languageOf, THEME_NAME } from '@/components/studio/monacoSetup'

const props = defineProps<{ proposal: Extract<Proposal, { kind: 'write' }> }>()
const emit = defineEmits<{ accept: []; reject: [] }>()

const { t } = useI18n()
const host = ref<HTMLElement | null>(null)
let diff: monaco.editor.IStandaloneDiffEditor | null = null
let original: monaco.editor.ITextModel | null = null
let modified: monaco.editor.ITextModel | null = null
let seq = 0

onMounted(() => {
  if (!host.value) return
  const language = languageOf(props.proposal.path)
  const id = ++seq
  const uri = (side: string): monaco.Uri =>
    monaco.Uri.from({ scheme: 'inmemory', authority: 'scrctl-diff', path: `/${Date.now()}-${id}/${side}/${props.proposal.path}` })
  original = monaco.editor.createModel(props.proposal.before ?? '', language, uri('before'))
  modified = monaco.editor.createModel(props.proposal.after, language, uri('after'))
  applyTheme()
  diff = monaco.editor.createDiffEditor(host.value, {
    ...editorOptions(),
    theme: THEME_NAME,
    readOnly: true,
    originalEditable: false,
    renderSideBySide: true,
    ignoreTrimWhitespace: false,
    enableSplitViewResizing: true
  })
  diff.setModel({ original, modified })
})

onUnmounted(() => {
  diff?.dispose()
  original?.dispose()
  modified?.dispose()
  diff = null
  original = null
  modified = null
})
</script>

<template>
  <div class="absolute inset-0 z-20 flex min-h-0 flex-col bg-background-dark">
    <div class="flex h-9 shrink-0 items-center justify-between gap-3 border-b border-white/10 bg-[#0B1020] px-3">
      <div class="flex min-w-0 items-center gap-2">
        <span class="material-symbols-outlined text-[15px] text-blue-400">difference</span>
        <span class="truncate font-code text-xs text-slate-200">{{ proposal.project }}/{{ proposal.path }}</span>
        <span v-if="proposal.before === null" class="shrink-0 rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] text-emerald-300">{{ t('studio.assistant.newFile') }}</span>
        <span class="shrink-0 font-code text-[11px] text-emerald-400">+{{ proposal.added }}</span>
        <span class="shrink-0 font-code text-[11px] text-rose-400">-{{ proposal.removed }}</span>
      </div>
      <div class="flex shrink-0 items-center gap-2">
        <span class="hidden text-[11px] text-slate-500 md:inline">{{ t('studio.assistant.reviewHint') }}</span>
        <button class="rounded-md border border-white/10 bg-white/5 px-3 py-1 text-[11px] font-bold text-slate-300 hover:bg-white/10" @click="emit('reject')">
          {{ t('studio.assistant.reject') }}
        </button>
        <button class="rounded-md bg-primary px-3 py-1 text-[11px] font-bold text-white hover:bg-blue-700" @click="emit('accept')">
          {{ t('studio.assistant.accept') }}
        </button>
      </div>
    </div>
    <div ref="host" class="min-h-0 flex-1 overflow-hidden"></div>
  </div>
</template>
