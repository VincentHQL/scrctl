<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import type { ScriptNode } from '@shared/types'
import { useScriptsStore } from '@/stores/scripts'
import { useUiStore } from '@/stores/ui'
import { scriptError } from '@/stores/scripts'
defineProps<{ nodes: ScriptNode[]; project: string }>()

const { t } = useI18n()
const scripts = useScriptsStore()
const ui = useUiStore()

function icon(node: ScriptNode): string {
  if (node.kind === 'folder') return 'folder'
  if (/\.(png|jpe?g|webp|gif|bmp)$/i.test(node.name)) return 'image'
  if (node.name.endsWith('.js')) return 'javascript'
  if (node.name.endsWith('.json')) return 'data_object'
  if (node.name.endsWith('.yaml') || node.name.endsWith('.yml')) return 'tune'
  return 'description'
}

function active(project: string, path: string): boolean {
  const tab = scripts.activeTab
  return tab?.project === project && tab.path === path
}

async function open(project: string, path: string): Promise<void> {
  try {
    await scripts.openFile(project, path)
  } catch (error) {
    ui.notify(scriptError(error), 'error')
  }
}

async function rename(project: string, node: ScriptNode): Promise<void> {
  const next = await ui.ask({
    title: node.kind === 'folder' ? t('studio.tree.renameFolder') : t('studio.tree.renameFile'),
    initial: node.path,
    confirmLabel: t('group.renameShort')
  })
  if (!next?.trim() || next.trim() === node.path) return
  try {
    await scripts.renamePath(project, node.path, next.trim())
  } catch (error) {
    ui.notify(scriptError(error), 'error')
  }
}

function dragStart(event: DragEvent, project: string, node: ScriptNode): void {
  event.stopPropagation()
  scripts.dragSource = { project, path: node.path }
  if (event.dataTransfer) {
    event.dataTransfer.effectAllowed = 'move'
    event.dataTransfer.setData('text/plain', node.path)
  }
}

/** `folder` is the drop target ('' = project root). Always claims the event so an outer folder cannot take over. */
function dragOver(event: DragEvent, project: string, folder: string): void {
  event.stopPropagation()
  if (!scripts.canDrop(project, folder)) {
    scripts.dropTarget = null
    return
  }
  event.preventDefault()
  if (event.dataTransfer) event.dataTransfer.dropEffect = 'move'
  scripts.dropTarget = folder
}

async function drop(event: DragEvent, project: string, folder: string): Promise<void> {
  event.stopPropagation()
  event.preventDefault()
  try {
    await scripts.dropInto(project, folder)
  } catch (error) {
    ui.notify(scriptError(error), 'error')
  }
}

async function remove(project: string, node: ScriptNode): Promise<void> {
  const ok = await ui.confirm(t('common.delete'), t('studio.tree.deleteMessage', { path: node.path }))
  if (!ok) return
  try {
    await scripts.removePath(project, node.path)
  } catch (error) {
    ui.notify(scriptError(error), 'error')
  }
}
</script>

<template>
  <div class="space-y-0.5">
    <div v-for="node in nodes" :key="node.path">
      <details
        v-if="node.kind === 'folder'"
        class="group/folder"
        open
        @dragover="dragOver($event, project, node.path)"
        @drop="drop($event, project, node.path)"
      >
        <summary
          class="group/row relative flex h-7 cursor-pointer list-none items-center gap-1.5 rounded-md px-2 text-xs text-slate-300 hover:bg-white/5"
          :class="scripts.dropTarget === node.path && scripts.dragSource?.project === project ? 'bg-primary/20 ring-1 ring-primary/60' : ''"
          draggable="true"
          @dragstart="dragStart($event, project, node)"
          @dragend="scripts.endDrag()"
        >
          <span class="material-symbols-outlined text-[15px] text-slate-500 transition-transform group-open/folder:rotate-90"
            >chevron_right</span
          >
          <span class="material-symbols-outlined text-[15px] text-blue-400">folder</span>
          <span class="min-w-0 flex-1 truncate">{{ node.name }}</span>
          <span class="absolute top-1/2 right-1 hidden -translate-y-1/2 items-center rounded bg-[#131a2b] group-hover/row:flex">
            <button class="rounded p-0.5 text-slate-500 hover:text-white" :title="t('group.renameShort')" @click.stop.prevent="rename(project, node)">
              <span class="material-symbols-outlined text-[14px]">edit</span>
            </button>
            <button class="rounded p-0.5 text-slate-500 hover:text-red-400" :title="t('common.delete')" @click.stop.prevent="remove(project, node)">
              <span class="material-symbols-outlined text-[14px]">delete</span>
            </button>
          </span>
        </summary>
        <div class="pl-4">
          <FileTree :nodes="node.children ?? []" :project="project" />
        </div>
      </details>
      <div
        v-else
        class="group/file relative flex h-7 items-center rounded-md hover:bg-white/5"
        :class="active(project, node.path) ? 'bg-primary/15' : ''"
        draggable="true"
        @dragstart="dragStart($event, project, node)"
        @dragend="scripts.endDrag()"
        @dragover="dragOver($event, project, scripts.parentOf(node.path))"
        @drop="drop($event, project, scripts.parentOf(node.path))"
      >
        <button
          class="flex h-full min-w-0 flex-1 items-center gap-2 px-2 text-left font-code text-xs"
          :class="active(project, node.path) ? 'text-blue-300' : 'text-slate-400 group-hover/file:text-slate-200'"
          @click="open(project, node.path)"
        >
          <span class="material-symbols-outlined text-[14px] text-blue-300/80">{{ icon(node) }}</span>
          <span class="min-w-0 truncate">{{ node.name }}</span>
        </button>
        <span class="absolute top-1/2 right-1 hidden -translate-y-1/2 items-center rounded bg-[#131a2b] group-hover/file:flex">
          <button class="rounded p-0.5 text-slate-500 hover:text-white" :title="t('group.renameShort')" @click="rename(project, node)">
            <span class="material-symbols-outlined text-[14px]">edit</span>
          </button>
          <button class="rounded p-0.5 text-slate-500 hover:text-red-400" :title="t('common.delete')" @click="remove(project, node)">
            <span class="material-symbols-outlined text-[14px]">delete</span>
          </button>
        </span>
      </div>
    </div>
  </div>
</template>
