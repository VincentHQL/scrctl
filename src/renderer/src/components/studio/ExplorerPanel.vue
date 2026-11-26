<script setup lang="ts">
import FileTree from './FileTree.vue'
import { useScriptsStore, scriptError } from '@/stores/scripts'
import { useUiStore } from '@/stores/ui'

const scripts = useScriptsStore()
const ui = useUiStore()

function projectOf(): string | null {
  if (scripts.activeProject) return scripts.activeProject
  ui.notify('先新建一个工程', 'error')
  return null
}

async function run(action: () => Promise<void>): Promise<void> {
  try {
    await action()
  } catch (error) {
    ui.notify(scriptError(error), 'error')
  }
}

async function createProject(): Promise<void> {
  const name = await ui.ask({ title: '新建工程', placeholder: 'SCR-EXAMPLE-001', confirmLabel: '创建' })
  if (!name?.trim()) return
  await run(() => scripts.createProject(name.trim()))
}

async function createFile(): Promise<void> {
  const project = projectOf()
  if (!project) return
  const name = await ui.ask({ title: '新建文件', placeholder: 'src/helper.js', confirmLabel: '创建' })
  if (!name?.trim()) return
  await run(() => scripts.createFile(project, name.trim()))
}

async function createFolder(): Promise<void> {
  const project = projectOf()
  if (!project) return
  const name = await ui.ask({ title: '新建文件夹', placeholder: 'src', confirmLabel: '创建' })
  if (!name?.trim()) return
  await run(() => scripts.createFolder(project, name.trim()))
}

async function deleteProject(name: string): Promise<void> {
  const ok = await ui.confirm('删除工程', `删除工程 ${name} 及其全部文件?这个操作不能撤销。`)
  if (!ok) return
  await run(() => scripts.deleteProject(name))
}
</script>

<template>
  <aside class="flex w-60 shrink-0 flex-col border-r border-white/5 bg-[#080B14]">
    <div class="flex h-9 shrink-0 items-center justify-between px-3">
      <span class="text-[11px] font-bold tracking-wider text-slate-500 uppercase">资源管理器</span>
      <div class="flex items-center gap-0.5 text-slate-500">
        <button class="rounded p-0.5 hover:bg-white/10 hover:text-white" title="新建文件" @click="createFile">
          <span class="material-symbols-outlined text-[15px]">note_add</span>
        </button>
        <button class="rounded p-0.5 hover:bg-white/10 hover:text-white" title="新建文件夹" @click="createFolder">
          <span class="material-symbols-outlined text-[15px]">create_new_folder</span>
        </button>
        <button class="rounded p-0.5 hover:bg-white/10 hover:text-white" title="新建工程" @click="createProject">
          <span class="material-symbols-outlined text-[15px]">library_add</span>
        </button>
      </div>
    </div>

    <div class="custom-scrollbar min-h-0 flex-1 overflow-y-auto">
      <details class="group border-b border-white/5" open>
        <summary class="flex cursor-pointer list-none items-center gap-1 px-2 py-1.5 text-[11px] font-bold tracking-wider text-slate-500 uppercase hover:bg-white/5">
          <span class="material-symbols-outlined text-[15px] transition-transform group-open:rotate-90">chevron_right</span>
          打开的编辑器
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
            <span v-if="scripts.dirty(tab)" class="ml-auto h-1.5 w-1.5 shrink-0 rounded-full bg-blue-400" title="未保存"></span>
          </button>
          <p v-if="!scripts.tabs.length" class="px-2 py-1 text-xs text-slate-600">还没有打开文件</p>
        </div>
      </details>

      <details v-for="project in scripts.projects" :key="project.name" class="group border-b border-white/5" open>
        <summary class="flex cursor-pointer list-none items-center gap-1 px-2 py-1.5 text-[11px] font-bold tracking-wider text-slate-300 uppercase hover:bg-white/5">
          <span class="material-symbols-outlined text-[15px] text-slate-500 transition-transform group-open:rotate-90">chevron_right</span>
          <span class="min-w-0 flex-1 truncate">{{ project.name }}</span>
          <span
            v-if="project.name === scripts.activeProject"
            class="shrink-0 rounded bg-primary/20 px-1 py-0.5 text-[9px] font-normal tracking-normal whitespace-nowrap text-blue-300 normal-case"
            >当前</span
          >
          <button
            class="shrink-0 rounded p-0.5 text-slate-500 hover:text-red-400"
            title="删除工程"
            @click.stop.prevent="deleteProject(project.name)"
          >
            <span class="material-symbols-outlined text-[14px]">delete</span>
          </button>
        </summary>
        <div class="px-2 pb-2" @click="scripts.activeProject = project.name">
          <FileTree :nodes="scripts.trees[project.name] ?? []" :project="project.name" />
          <p v-if="!(scripts.trees[project.name] ?? []).length" class="px-2 py-1 text-xs text-slate-600">空工程</p>
        </div>
      </details>

      <div v-if="!scripts.projects.length" class="px-3 py-4 text-xs text-slate-600">
        还没有工程
        <button class="mt-2 block text-blue-400 hover:text-blue-300" @click="createProject">新建工程</button>
      </div>
    </div>
  </aside>
</template>
