<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import type { ScriptImportResult } from '@shared/types'
import FileTree from '@/components/studio/FileTree.vue'
import { tn } from '@/i18n'
import { useScriptsStore, scriptError } from '@/stores/scripts'
import { useUiStore } from '@/stores/ui'

const { t } = useI18n()
const scripts = useScriptsStore()
const ui = useUiStore()

function projectOf(): string | null {
  if (scripts.activeProject) return scripts.activeProject
  ui.notify(t('studio.explorer.needProject'), 'error')
  return null
}

async function run(action: () => Promise<void>): Promise<void> {
  try {
    await action()
  } catch (error) {
    ui.notify(scriptError(error), 'error')
  }
}

async function createFile(): Promise<void> {
  const project = projectOf()
  if (!project) return
  const name = await ui.ask({ title: t('studio.explorer.newFile'), placeholder: 'src/helper.js', confirmLabel: t('common.create') })
  if (!name?.trim()) return
  await run(() => scripts.createFile(project, name.trim()))
}

async function createFolder(): Promise<void> {
  const project = projectOf()
  if (!project) return
  const name = await ui.ask({ title: t('studio.explorer.newFolder'), placeholder: 'src', confirmLabel: t('common.create') })
  if (!name?.trim()) return
  await run(() => scripts.createFolder(project, name.trim()))
}

function importSummary(result: ScriptImportResult, what: string): string {
  const skipped = result.skipped ? t('studio.explorer.importSkipped', { n: result.skipped }) : ''
  return tn('studio.explorer.importSummary', result.imported, { what, skipped })
}

async function importFiles(): Promise<void> {
  const project = projectOf()
  if (!project) return
  await run(async () => {
    const result = await scripts.importFiles(project)
    if (result) ui.notify(importSummary(result, t('studio.explorer.importedTo', { project })), 'success')
  })
}

function dragLeave(event: DragEvent): void {
  if (!(event.currentTarget as HTMLElement).contains(event.relatedTarget as Node | null)) scripts.dropTarget = null
}

/** Dropping on a project's header or empty space moves the dragged entry to the project root. */
function dragOverRoot(event: DragEvent, project: string): void {
  if (!scripts.canDrop(project, '')) {
    scripts.dropTarget = null
    return
  }
  event.preventDefault()
  if (event.dataTransfer) event.dataTransfer.dropEffect = 'move'
  scripts.dropTarget = ''
}

async function dropRoot(event: DragEvent, project: string): Promise<void> {
  event.preventDefault()
  await run(() => scripts.dropInto(project, ''))
}
</script>

<template>
  <aside class="flex min-w-0 flex-1 flex-col border-r border-white/5 bg-[#080B14]">
    <div class="flex h-9 shrink-0 items-center justify-between px-3">
      <span class="text-[11px] font-bold tracking-wider text-slate-500 uppercase">{{ t('studio.activity.explorer') }}</span>
      <div class="flex items-center gap-0.5 text-slate-500">
        <button class="rounded p-0.5 hover:bg-white/10 hover:text-white" :title="t('studio.explorer.newFile')" @click="createFile">
          <span class="material-symbols-outlined text-[15px]">note_add</span>
        </button>
        <button class="rounded p-0.5 hover:bg-white/10 hover:text-white" :title="t('studio.explorer.newFolder')" @click="createFolder">
          <span class="material-symbols-outlined text-[15px]">create_new_folder</span>
        </button>
        <button class="rounded p-0.5 hover:bg-white/10 hover:text-white" :title="t('studio.explorer.importFilesTitle')" @click="importFiles">
          <span class="material-symbols-outlined text-[15px]">upload_file</span>
        </button>
      </div>
    </div>

    <div class="custom-scrollbar min-h-0 flex-1 overflow-y-auto" @dragleave="dragLeave">
      <details class="group border-b border-white/5" open>
        <summary class="flex cursor-pointer list-none items-center gap-1 px-2 py-1.5 text-[11px] font-bold tracking-wider text-slate-500 uppercase hover:bg-white/5">
          <span class="material-symbols-outlined text-[15px] transition-transform group-open:rotate-90">chevron_right</span>
          {{ t('studio.explorer.openEditors') }}
        </summary>
        <div class="space-y-0.5 px-2 pb-2">
          <button
            v-for="tab in scripts.tabs"
            :key="tab.id"
            class="flex w-full items-center gap-1.5 rounded-md px-2 py-1 text-left font-code text-xs"
            :class="tab.id === scripts.activeId ? 'bg-primary/15 text-blue-300' : 'text-slate-400 hover:bg-white/5 hover:text-slate-200'"
            @click="scripts.activate(tab.id)"
          >
            <span class="truncate">{{ tab.name }}</span>
            <span v-if="scripts.dirty(tab)" class="ml-auto h-1.5 w-1.5 shrink-0 rounded-full bg-blue-400" :title="t('studio.tabs.unsaved')"></span>
          </button>
          <p v-if="!scripts.tabs.length" class="px-2 py-1 text-xs text-slate-600">{{ t('studio.explorer.noOpenFiles') }}</p>
        </div>
      </details>

      <div
        v-if="scripts.activeProject"
        class="border-b border-white/5"
        @dragover="dragOverRoot($event, scripts.activeProject)"
        @drop="dropRoot($event, scripts.activeProject)"
      >
        <div
          class="flex h-8 items-center gap-1 px-2 text-[11px] font-bold tracking-wider text-slate-300 uppercase"
          :class="scripts.dropTarget === '' ? 'bg-primary/20 ring-1 ring-primary/60 ring-inset' : ''"
        >
          <span class="material-symbols-outlined text-[15px] text-blue-400">folder_code</span>
          <span class="min-w-0 flex-1 truncate" :title="scripts.activeProject">{{ scripts.activeProject }}</span>
        </div>
        <div class="px-2 pb-2">
          <FileTree :nodes="scripts.trees[scripts.activeProject] ?? []" :project="scripts.activeProject" />
          <p v-if="!(scripts.trees[scripts.activeProject] ?? []).length" class="px-2 py-1 text-xs text-slate-600">{{ t('studio.explorer.emptyProject') }}</p>
        </div>
      </div>
    </div>
  </aside>
</template>
