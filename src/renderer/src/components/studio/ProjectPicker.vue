<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import type { ScriptImportResult } from '@shared/types'
import { tn } from '@/i18n'
import { scriptError, useScriptsStore } from '@/stores/scripts'
import { useUiStore } from '@/stores/ui'

const { t } = useI18n()
const scripts = useScriptsStore()
const ui = useUiStore()

const query = ref('')
const busy = ref(false)

const visible = computed(() => {
  const q = query.value.trim().toLowerCase()
  if (!q) return scripts.projects
  return scripts.projects.filter((project) =>
    `${project.name} ${project.description ?? ''}`.toLowerCase().includes(q)
  )
})

async function run(action: () => Promise<void>): Promise<void> {
  if (busy.value) return
  busy.value = true
  try {
    await action()
  } catch (error) {
    ui.notify(scriptError(error), 'error')
  } finally {
    busy.value = false
  }
}

async function open(name: string): Promise<void> {
  await run(() => scripts.openProject(name))
}

async function refresh(): Promise<void> {
  await run(() => scripts.showProjects())
}

async function changeWorkspace(): Promise<void> {
  await run(async () => {
    await scripts.chooseWorkspace()
  })
}

async function createProject(): Promise<void> {
  const name = await ui.ask({
    title: t('studio.explorer.newProject'),
    placeholder: 'SCR-EXAMPLE-001',
    confirmLabel: t('common.create')
  })
  if (!name?.trim()) return
  await run(async () => {
    await scripts.createProject(name.trim())
    await scripts.openProject(name.trim())
  })
}

function importSummary(result: ScriptImportResult, what: string): string {
  const skipped = result.skipped ? t('studio.explorer.importSkipped', { n: result.skipped }) : ''
  return tn('studio.explorer.importSummary', result.imported, { what, skipped })
}

async function importProject(): Promise<void> {
  await run(async () => {
    const result = await scripts.importProject()
    if (result) ui.notify(importSummary(result, t('studio.explorer.importedProject', { name: result.name })), 'success')
  })
}

async function renameProject(name: string): Promise<void> {
  const next = await ui.ask({
    title: t('studio.explorer.renameProject'),
    initial: name,
    confirmLabel: t('group.renameShort')
  })
  if (!next?.trim() || next.trim() === name) return
  await run(() => scripts.renameProject(name, next.trim()))
}

async function duplicateProject(name: string): Promise<void> {
  await run(async () => {
    const copy = await scripts.duplicateProject(name)
    if (copy) ui.notify(t('studio.explorer.copiedAs', { name: copy }), 'success')
  })
}

async function exportProject(name: string): Promise<void> {
  await run(async () => {
    const path = await scripts.exportProject(name)
    if (path) ui.notify(t('studio.explorer.exportedTo', { path }), 'success')
  })
}

async function deleteProject(name: string): Promise<void> {
  const ok = await ui.confirm(t('studio.explorer.deleteProject'), t('studio.explorer.deleteProjectMessage', { name }))
  if (!ok) return
  await run(() => scripts.deleteProject(name))
}

const iconButton = 'rounded p-1 text-slate-500 transition-colors hover:bg-white/10 hover:text-white'
</script>

<template>
  <div class="flex min-h-0 flex-1 flex-col">
    <!-- header -->
    <div class="flex shrink-0 flex-wrap items-center gap-3 border-b border-white/5 px-6 py-4">
      <div class="min-w-0 flex-1">
        <div class="flex items-center gap-2">
          <h2 class="text-sm font-bold text-white">{{ t('studio.picker.title') }}</h2>
          <span class="rounded bg-white/10 px-1.5 py-0.5 text-[10px] text-slate-400">
            {{ tn('studio.picker.count', scripts.projects.length) }}
          </span>
        </div>
        <div class="mt-1 flex min-w-0 items-center gap-1.5 text-[11px] text-slate-500">
          <span class="material-symbols-outlined text-[14px]">folder_open</span>
          <span class="shrink-0">{{ t('studio.workspace.label') }}</span>
          <span class="min-w-0 truncate font-code text-slate-300" :title="scripts.workspace ?? ''">{{ scripts.workspace }}</span>
          <button type="button" class="shrink-0 text-blue-400 hover:text-blue-300" @click="changeWorkspace">
            {{ t('studio.workspace.change') }}
          </button>
        </div>
      </div>
      <div class="flex shrink-0 items-center gap-2">
        <label class="relative">
          <span class="material-symbols-outlined pointer-events-none absolute top-1/2 left-2 -translate-y-1/2 text-[15px] text-slate-500">search</span>
          <input
            v-model="query"
            type="text"
            :placeholder="t('studio.picker.search')"
            class="w-48 rounded-lg border border-white/10 bg-white/5 py-1.5 pr-2 pl-7 text-xs text-white outline-none placeholder:text-slate-500 focus:border-primary"
          />
        </label>
        <button type="button" :class="iconButton" :title="t('studio.picker.refresh')" :disabled="busy" @click="refresh">
          <span class="material-symbols-outlined text-[18px]">refresh</span>
        </button>
        <button
          type="button"
          class="flex items-center gap-1 rounded-lg border border-white/10 px-3 py-1.5 text-xs whitespace-nowrap text-slate-200 transition-colors hover:bg-white/10"
          @click="importProject"
        >
          <span class="material-symbols-outlined text-[16px]">drive_folder_upload</span>{{ t('studio.explorer.importFolder') }}
        </button>
        <button
          type="button"
          class="flex items-center gap-1 rounded-lg bg-primary px-3 py-1.5 text-xs font-bold whitespace-nowrap text-white shadow-lg shadow-primary/20 transition-colors hover:bg-blue-700"
          @click="createProject"
        >
          <span class="material-symbols-outlined text-[16px]">library_add</span>{{ t('studio.explorer.newProject') }}
        </button>
      </div>
    </div>

    <!-- list -->
    <div class="custom-scrollbar min-h-0 flex-1 overflow-y-auto p-6">
      <div
        v-if="scripts.loadError"
        class="mx-auto flex max-w-md flex-col items-center gap-3 rounded-xl border border-red-500/30 bg-red-500/10 p-6 text-center"
      >
        <span class="material-symbols-outlined text-3xl text-red-400">error</span>
        <p class="text-xs font-bold text-red-300">{{ t('studio.picker.loadFailed') }}</p>
        <p class="text-xs text-slate-300">{{ scripts.loadError }}</p>
        <button
          type="button"
          class="flex items-center gap-1.5 rounded-lg bg-primary px-4 py-2 text-xs font-bold text-white transition-colors hover:bg-blue-700"
          @click="changeWorkspace"
        >
          <span class="material-symbols-outlined text-[16px]">folder</span>{{ t('studio.workspace.choose') }}
        </button>
      </div>

      <div
        v-else-if="!scripts.projects.length"
        class="mx-auto flex max-w-md flex-col items-center gap-2 py-16 text-center text-slate-500"
      >
        <span class="material-symbols-outlined text-4xl text-slate-600">folder_off</span>
        <p class="text-sm text-slate-300">{{ t('studio.picker.empty') }}</p>
        <p class="text-xs leading-relaxed">{{ t('studio.picker.emptyHint') }}</p>
      </div>

      <p v-else-if="!visible.length" class="py-16 text-center text-xs text-slate-500">{{ t('studio.picker.noMatch') }}</p>

      <div v-else class="grid grid-cols-[repeat(auto-fill,minmax(260px,1fr))] gap-3">
        <div
          v-for="project in visible"
          :key="project.name"
          role="button"
          tabindex="0"
          :title="t('studio.picker.open')"
          class="group relative flex cursor-pointer flex-col gap-2 rounded-xl border border-white/10 bg-white/5 p-4 transition-colors hover:border-primary/50 hover:bg-primary/5 focus:border-primary focus:outline-none"
          @click="open(project.name)"
          @keydown.enter.self="open(project.name)"
        >
          <div class="flex items-center gap-2">
            <span class="material-symbols-outlined text-lg text-blue-400">folder_code</span>
            <span class="min-w-0 flex-1 truncate font-code text-xs font-bold text-white">{{ project.name }}</span>
          </div>
          <p class="line-clamp-2 min-h-8 text-[11px] leading-4 text-slate-400">
            {{ project.description || t('studio.picker.noDescription') }}
          </p>
          <p v-if="project.entry" class="truncate font-code text-[10px] text-slate-500">
            {{ t('studio.picker.entry', { entry: project.entry }) }}
          </p>
          <span class="absolute top-2 right-2 hidden items-center rounded bg-[#131a2b] group-focus-within:flex group-hover:flex">
            <button type="button" :class="iconButton" :title="t('studio.explorer.renameProject')" @click.stop="renameProject(project.name)">
              <span class="material-symbols-outlined text-[15px]">edit</span>
            </button>
            <button type="button" :class="iconButton" :title="t('studio.explorer.duplicateProject')" @click.stop="duplicateProject(project.name)">
              <span class="material-symbols-outlined text-[15px]">content_copy</span>
            </button>
            <button type="button" :class="iconButton" :title="t('studio.explorer.exportProject')" @click.stop="exportProject(project.name)">
              <span class="material-symbols-outlined text-[15px]">download</span>
            </button>
            <button type="button" :class="[iconButton, 'hover:text-red-400']" :title="t('studio.explorer.deleteProject')" @click.stop="deleteProject(project.name)">
              <span class="material-symbols-outlined text-[15px]">delete</span>
            </button>
          </span>
        </div>
      </div>
    </div>
  </div>
</template>
