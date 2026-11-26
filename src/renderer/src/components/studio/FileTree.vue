<script setup lang="ts">
import type { ScriptNode } from '@shared/types'
import { useScriptsStore } from '@/stores/scripts'
import { useUiStore } from '@/stores/ui'
import { scriptError } from '@/stores/scripts'
defineProps<{ nodes: ScriptNode[]; project: string }>()

const scripts = useScriptsStore()
const ui = useUiStore()

function icon(node: ScriptNode): string {
  if (node.kind === 'folder') return 'folder'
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
    title: node.kind === 'folder' ? '重命名文件夹' : '重命名文件',
    initial: node.path,
    confirmLabel: '重命名'
  })
  if (!next?.trim() || next.trim() === node.path) return
  try {
    await scripts.renamePath(project, node.path, next.trim())
  } catch (error) {
    ui.notify(scriptError(error), 'error')
  }
}

async function remove(project: string, node: ScriptNode): Promise<void> {
  const ok = await ui.confirm('删除', `删除 ${node.path}?这个操作不能撤销。`)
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
      <details v-if="node.kind === 'folder'" class="group/folder" open>
        <summary
          class="group/row flex cursor-pointer list-none items-center gap-1.5 rounded-md px-2 py-1 text-xs text-slate-300 hover:bg-white/5"
        >
          <span class="material-symbols-outlined text-[15px] text-slate-500 transition-transform group-open/folder:rotate-90"
            >chevron_right</span
          >
          <span class="material-symbols-outlined text-[15px] text-blue-400">folder</span>
          <span class="min-w-0 flex-1 truncate">{{ node.name }}</span>
          <span class="hidden shrink-0 items-center group-hover/row:flex">
            <button class="rounded p-0.5 text-slate-500 hover:text-white" title="重命名" @click.stop.prevent="rename(project, node)">
              <span class="material-symbols-outlined text-[14px]">edit</span>
            </button>
            <button class="rounded p-0.5 text-slate-500 hover:text-red-400" title="删除" @click.stop.prevent="remove(project, node)">
              <span class="material-symbols-outlined text-[14px]">delete</span>
            </button>
          </span>
        </summary>
        <div class="pl-4">
          <FileTree :nodes="node.children ?? []" :project="project" />
        </div>
      </details>
      <div v-else class="group/file flex items-center rounded-md pr-1 hover:bg-white/5" :class="active(project, node.path) ? 'bg-primary/15' : ''">
        <button
          class="flex min-w-0 flex-1 items-center gap-2 px-2 py-1 text-left font-code text-xs"
          :class="active(project, node.path) ? 'text-blue-300' : 'text-slate-400 group-hover/file:text-slate-200'"
          @click="open(project, node.path)"
        >
          <span class="material-symbols-outlined text-[14px] text-blue-300/80">{{ icon(node) }}</span>
          <span class="min-w-0 truncate">{{ node.name }}</span>
        </button>
        <button
          class="hidden shrink-0 rounded p-0.5 text-slate-500 hover:text-white group-hover/file:block"
          title="重命名"
          @click="rename(project, node)"
        >
          <span class="material-symbols-outlined text-[14px]">edit</span>
        </button>
        <button
          class="hidden shrink-0 rounded p-0.5 text-slate-500 hover:text-red-400 group-hover/file:block"
          title="删除"
          @click="remove(project, node)"
        >
          <span class="material-symbols-outlined text-[14px]">delete</span>
        </button>
      </div>
    </div>
  </div>
</template>
