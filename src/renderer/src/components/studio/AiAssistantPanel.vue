<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { inlineParts, isApplicable, splitBlocks } from '@/components/studio/ai/markdown'
import { useAssistantStore, type ToolItem } from '@/stores/assistant'
import { useScriptsStore } from '@/stores/scripts'

const { t, te } = useI18n()
const assistant = useAssistantStore()
const scripts = useScriptsStore()
const draft = ref('')
const scroller = ref<HTMLElement | null>(null)
const copied = ref('')

const prompts = computed(() => [
  t('studio.assistant.prompt1'),
  t('studio.assistant.prompt2'),
  t('studio.assistant.prompt3'),
  t('studio.assistant.prompt4')
])

const TOOL_ICONS: Record<string, string> = {
  list_projects: 'folder_open',
  list_files: 'folder_open',
  read_file: 'description',
  search_in_files: 'search',
  get_editor_context: 'visibility',
  read_api_doc: 'menu_book',
  write_file: 'edit_document',
  edit_file: 'edit_document',
  create_project: 'create_new_folder',
  create_folder: 'create_new_folder',
  rename_path: 'drive_file_rename_outline',
  delete_path: 'delete',
  run_script: 'play_arrow',
  stop_script: 'stop'
}

function toolLabel(name: string): string {
  const key = `studio.assistant.tools.${name}`
  return te(key) ? t(key) : name
}

function statusIcon(item: ToolItem): string {
  if (item.status === 'done') return 'check_circle'
  if (item.status === 'error') return 'error'
  if (item.status === 'waiting') return 'hourglass_top'
  return 'progress_activity'
}

function statusClass(item: ToolItem): string {
  if (item.status === 'done') return 'text-emerald-400'
  if (item.status === 'error') return 'text-rose-400'
  if (item.status === 'waiting') return 'text-amber-400'
  return 'animate-spin text-slate-400'
}

function proposalText(item: ToolItem): string {
  const proposal = item.proposal
  if (!proposal) return ''
  if (proposal.kind === 'rename') return t('studio.assistant.renameText', { from: proposal.from, to: proposal.to })
  if (proposal.kind === 'delete') {
    return t(proposal.folder ? 'studio.assistant.deleteFolderText' : 'studio.assistant.deleteText', { path: proposal.path })
  }
  return `${proposal.project}/${proposal.path}`
}

async function send(text = draft.value): Promise<void> {
  const content = text.trim()
  if (!content || assistant.running) return
  draft.value = ''
  await assistant.send(content)
}

function onEnter(event: KeyboardEvent): void {
  // Enter that confirms an IME candidate must not send
  if (event.isComposing) return
  event.preventDefault()
  void send()
}

async function copy(code: string, key: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(code)
    copied.value = key
    setTimeout(() => {
      if (copied.value === key) copied.value = ''
    }, 1500)
  } catch {
    // clipboard not available
  }
}

watch(
  () => assistant.items,
  async () => {
    await nextTick()
    const element = scroller.value
    if (element) element.scrollTop = element.scrollHeight
  },
  { deep: true }
)

const badge = computed(() => (assistant.needsSetup ? t('studio.assistant.setup') : (assistant.config?.model ?? '')))
</script>

<template>
  <aside class="relative flex min-w-0 flex-1 flex-col border-l border-white/5 bg-[#080B14]">
    <div class="flex h-9 shrink-0 items-center justify-between gap-1 border-b border-white/5 px-3">
      <div class="flex min-w-0 items-center gap-1.5">
        <span class="material-symbols-outlined text-[15px] text-blue-400">auto_awesome</span>
        <span class="truncate text-[11px] font-bold tracking-wider text-slate-300 uppercase">{{ t('studio.assistant.title') }}</span>
      </div>
      <div class="flex min-w-0 items-center gap-1">
        <button
          v-if="badge"
          class="max-w-28 truncate rounded border px-1.5 py-0.5 font-code text-[9px] whitespace-nowrap"
          :class="assistant.needsSetup ? 'border-amber-400/40 bg-amber-400/10 text-amber-300' : 'border-white/10 bg-white/5 text-slate-400 hover:text-slate-200'"
          :title="t('studio.assistant.settings')"
          @click="assistant.openSettings()"
        >
          {{ badge }}
        </button>
        <button
          v-if="assistant.items.length"
          class="rounded p-1 text-slate-400 hover:bg-white/10 hover:text-white"
          :title="t('studio.assistant.newChat')"
          @click="assistant.reset()"
        >
          <span class="material-symbols-outlined text-[15px]">add_comment</span>
        </button>
        <button class="rounded p-1 text-slate-400 hover:bg-white/10 hover:text-white" :title="t('studio.assistant.settings')" @click="assistant.openSettings()">
          <span class="material-symbols-outlined text-[15px]">tune</span>
        </button>
      </div>
    </div>

    <div ref="scroller" class="custom-scrollbar min-h-0 flex-1 space-y-2.5 overflow-y-auto p-3">
      <p v-if="!assistant.items.length" class="text-xs leading-relaxed text-slate-500">
        {{ t('studio.assistant.intro') }}
      </p>

      <template v-for="item in assistant.items" :key="item.id">
        <div v-if="item.kind === 'user'" class="flex justify-end">
          <div class="max-w-[92%] rounded-lg border border-primary/30 bg-primary/15 px-3 py-2 text-xs leading-relaxed whitespace-pre-wrap text-slate-100 select-text">{{ item.text }}</div>
        </div>

        <div v-else-if="item.kind === 'assistant'" class="min-w-0 space-y-1.5 text-xs leading-relaxed text-slate-300 select-text">
          <template v-for="(block, index) in splitBlocks(item.text)" :key="index">
            <p v-if="block.type === 'text'" class="break-words whitespace-pre-wrap">
              <template v-for="(part, partIndex) in inlineParts(block.text)" :key="partIndex">
                <code v-if="part.code" class="rounded bg-primary/15 px-1 py-px font-code text-[11px] text-blue-300">{{ part.text }}</code>
                <template v-else>{{ part.text }}</template>
              </template>
            </p>
            <div v-else class="surface-dark overflow-hidden rounded-lg border border-white/15 bg-[#0b0f1a] shadow-sm">
              <div class="flex items-center justify-between border-b border-white/10 bg-white/5 px-2 py-1">
                <span class="font-code text-[10px] text-slate-500">{{ block.lang || 'text' }}</span>
                <div class="flex items-center gap-1">
                  <button class="rounded px-1.5 py-0.5 text-[10px] text-slate-400 hover:bg-white/10 hover:text-white" @click="copy(block.code, `${item.id}-${index}`)">
                    {{ copied === `${item.id}-${index}` ? t('studio.assistant.copied') : t('studio.assistant.copy') }}
                  </button>
                  <button
                    v-if="!block.open && isApplicable(block.lang) && scripts.activeTab"
                    class="rounded px-1.5 py-0.5 text-[10px] text-blue-300 hover:bg-white/10 disabled:opacity-40"
                    :disabled="assistant.running"
                    :title="t('studio.assistant.applyHint')"
                    @click="assistant.applyCode(block.code)"
                  >
                    {{ t('studio.assistant.apply') }}
                  </button>
                </div>
              </div>
              <pre class="custom-scrollbar overflow-x-auto p-2.5 font-code text-[11px] leading-relaxed text-slate-200">{{ block.code }}</pre>
            </div>
          </template>
          <span v-if="item.streaming && !item.text" class="inline-flex items-center gap-1 text-slate-500">
            <span class="material-symbols-outlined animate-spin text-[13px]">progress_activity</span>
            {{ t('studio.assistant.thinking') }}
          </span>
        </div>

        <div v-else-if="item.kind === 'tool'" class="rounded-lg border border-white/10 bg-white/[0.03] text-[11px]">
          <div class="flex min-w-0 items-center gap-1.5 px-2 py-1.5">
            <span class="material-symbols-outlined shrink-0 text-[14px]" :class="statusClass(item)">{{ statusIcon(item) }}</span>
            <span class="material-symbols-outlined shrink-0 text-[14px] text-slate-500">{{ TOOL_ICONS[item.name] ?? 'build' }}</span>
            <span class="shrink-0 font-bold text-slate-300">{{ toolLabel(item.name) }}</span>
            <span class="min-w-0 flex-1 truncate font-code text-slate-500" :title="item.summary">{{ item.summary }}</span>
            <span
              v-if="item.detail"
              class="max-w-[40%] shrink truncate font-code"
              :class="item.status === 'error' ? 'text-rose-300' : 'text-slate-500'"
              :title="item.detail"
            >
              {{ item.detail }}
            </span>
          </div>
          <div v-if="item.proposal" class="space-y-1.5 border-t border-white/5 px-2 py-1.5">
            <p class="font-code break-all text-slate-400">{{ proposalText(item) }}</p>
            <div v-if="item.proposal.kind === 'write'" class="font-code text-[10px]">
              <span class="text-emerald-400">+{{ item.proposal.added }}</span>
              <span class="ml-1.5 text-rose-400">-{{ item.proposal.removed }}</span>
              <span v-if="item.proposal.before === null" class="ml-1.5 text-slate-500">{{ t('studio.assistant.newFile') }}</span>
            </div>
            <div v-if="item.decision === 'pending'" class="flex gap-1.5">
              <button class="rounded bg-primary px-2 py-1 text-[10px] font-bold text-white hover:bg-blue-700" @click="assistant.decide(item.id, true)">
                {{ t('studio.assistant.accept') }}
              </button>
              <button class="rounded border border-white/10 px-2 py-1 text-[10px] font-bold text-slate-300 hover:bg-white/10" @click="assistant.decide(item.id, false)">
                {{ t('studio.assistant.reject') }}
              </button>
              <span v-if="item.proposal.kind === 'write'" class="self-center text-[10px] text-slate-500">{{ t('studio.assistant.diffInEditor') }}</span>
            </div>
            <p v-else-if="item.decision === 'rejected'" class="text-[10px] text-slate-500">{{ t('studio.assistant.rejected') }}</p>
          </div>
          <div v-if="item.undo && item.status === 'done'" class="border-t border-white/5 px-2 py-1">
            <button v-if="!item.undone" class="text-[10px] font-bold text-blue-300 hover:text-blue-200 disabled:opacity-40" :disabled="assistant.running" @click="assistant.undo(item)">
              {{ t('studio.assistant.undo') }}
            </button>
            <span v-else class="text-[10px] text-slate-500">{{ t('studio.assistant.undone') }}</span>
          </div>
        </div>

        <p
          v-else
          class="rounded-md px-2.5 py-1.5 text-[11px] leading-relaxed break-words select-text"
          :class="item.tone === 'error' ? 'bg-rose-500/10 text-rose-300' : 'bg-white/5 text-slate-400'"
        >
          {{ item.text }}
        </p>
      </template>
    </div>

    <div v-if="!assistant.items.length" class="border-t border-white/5 px-3 pt-2">
      <div class="flex flex-wrap gap-1.5">
        <button
          v-for="prompt in prompts"
          :key="prompt"
          class="rounded-md border border-white/10 bg-white/5 px-2 py-1 text-[10px] text-slate-400 hover:bg-white/10 hover:text-slate-200"
          @click="draft = prompt"
        >
          {{ prompt }}
        </button>
      </div>
    </div>
    <form class="p-3 pt-2" @submit.prevent="send()">
      <div class="rounded-lg border border-white/10 bg-background-dark p-2 focus-within:border-primary/60">
        <textarea
          v-model="draft"
          class="custom-scrollbar h-16 w-full resize-none bg-transparent text-xs text-slate-100 outline-none placeholder:text-slate-600"
          :placeholder="t('studio.assistant.placeholder')"
          @keydown.enter.exact="onEnter"
        ></textarea>
        <div class="flex items-center justify-between gap-2">
          <span v-if="scripts.activeTab" class="min-w-0 truncate font-code text-[10px] text-slate-600" :title="scripts.activeTab.path">{{ scripts.activeTab.name }}</span>
          <span v-else></span>
          <button
            v-if="assistant.running"
            type="button"
            class="flex items-center gap-1 rounded-md border border-white/10 bg-white/5 px-2.5 py-1 text-[11px] font-bold text-slate-200 hover:bg-white/10"
            @click="assistant.stop()"
          >
            <span class="material-symbols-outlined text-[13px]">stop_circle</span>
            {{ t('studio.assistant.stop') }}
          </button>
          <button v-else class="flex items-center gap-1 rounded-md bg-primary px-2.5 py-1 text-[11px] font-bold text-white hover:bg-blue-700 disabled:opacity-50" type="submit" :disabled="!draft.trim()">
            <span class="material-symbols-outlined text-[13px]">send</span>
            {{ t('assistant.send') }}
          </button>
        </div>
      </div>
    </form>

  </aside>
</template>
