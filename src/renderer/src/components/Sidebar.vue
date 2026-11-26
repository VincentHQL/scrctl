<script setup lang="ts">
import GroupItem from './GroupItem.vue'
import { useDevicesStore } from '@/stores/devices'
import { useFiltersStore } from '@/stores/filters'
import { useGroupsStore } from '@/stores/groups'
import { useUiStore } from '@/stores/ui'

const devices = useDevicesStore()
const filters = useFiltersStore()
const groups = useGroupsStore()
const ui = useUiStore()

async function addGroup(): Promise<void> {
  const name = await ui.ask({ title: '新建分组', placeholder: '分组名称', confirmLabel: '创建' })
  if (name?.trim()) groups.add(name)
}
</script>

<template>
  <aside class="flex w-64 shrink-0 flex-col border-r border-white/5 bg-[#080B14]">
    <div class="flex items-center gap-3 p-5">
      <div class="rounded-lg bg-linear-to-br from-primary to-blue-600 p-1.5 shadow-lg shadow-primary/20">
        <span class="material-symbols-outlined text-xl text-white">grid_view</span>
      </div>
      <div class="flex flex-col">
        <h1 class="text-sm leading-none font-bold tracking-tight text-white">群控专家系统</h1>
        <p class="mt-1 text-[9px] font-bold text-primary uppercase">PRO GROUP MANAGER</p>
      </div>
    </div>

    <div class="custom-scrollbar flex-1 space-y-1 overflow-y-auto px-3">
      <div class="px-3 py-2 text-[10px] font-bold tracking-wider text-slate-500 uppercase">设备视图</div>

      <button
        class="flex w-full items-center justify-between rounded-lg border px-3 py-2.5 transition-colors"
        :class="
          filters.selection.kind === 'all'
            ? 'border-primary/20 bg-primary/10 text-blue-400'
            : 'border-transparent text-slate-400 hover:bg-white/5'
        "
        @click="filters.selection = { kind: 'all' }"
      >
        <div class="flex items-center gap-2.5">
          <span class="material-symbols-outlined text-[20px]">hub</span>
          <span class="text-sm font-semibold">所有设备</span>
        </div>
        <span class="text-[10px] font-bold opacity-80">{{ devices.total }}</span>
      </button>

      <button
        class="flex w-full items-center justify-between rounded-lg border px-3 py-2.5 transition-colors"
        :class="
          filters.selection.kind === 'ungrouped'
            ? 'border-primary/20 bg-primary/10 text-blue-400'
            : 'border-transparent text-slate-400 hover:bg-white/5'
        "
        @click="filters.selection = { kind: 'ungrouped' }"
      >
        <div class="flex items-center gap-2.5">
          <span class="material-symbols-outlined text-[20px]">device_unknown</span>
          <span class="text-sm font-medium">未分组设备</span>
        </div>
        <span class="text-[10px] font-bold opacity-60">{{ groups.ungroupedCount }}</span>
      </button>

      <div class="mx-2 my-3 h-px bg-white/5"></div>

      <div class="flex items-center justify-between px-3 py-2 text-[10px] font-bold tracking-wider text-slate-500 uppercase">
        <span>用户自定义分组</span>
        <button class="transition-colors hover:text-primary" title="新建分组" @click="addGroup">
          <span class="material-symbols-outlined text-sm">add_circle</span>
        </button>
      </div>

      <div class="space-y-0.5 pb-3">
        <GroupItem v-for="node in groups.tree" :key="node.id" :node="node" :depth="0" />
        <p v-if="!groups.tree.length" class="px-3 py-2 text-xs text-slate-600">
          还没有分组,点击右上角的 + 新建
        </p>
      </div>
    </div>

    <div class="mt-auto space-y-4 border-t border-white/5 p-4">
      <div class="flex items-center justify-around px-2 text-slate-500">
        <button class="transition-colors hover:text-white" title="系统设置" @click="ui.settingsOpen = true">
          <span class="material-symbols-outlined text-xl">settings</span>
        </button>
      </div>
    </div>
  </aside>
</template>
