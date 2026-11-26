<script setup lang="ts">
import { computed } from 'vue'
import type { BatchAction } from '@shared/types'
import { runBatchAction } from '@/services/actions'
import { useFiltersStore } from '@/stores/filters'
import { useGroupsStore } from '@/stores/groups'
import { useSelectionStore } from '@/stores/selection'
import { useSyncStore } from '@/stores/sync'
import { useTasksStore } from '@/stores/tasks'
import { useUiStore } from '@/stores/ui'
import type { ViewMode } from '@/types'

const filters = useFiltersStore()
const groups = useGroupsStore()
const selection = useSelectionStore()
const sync = useSyncStore()
const tasks = useTasksStore()
const ui = useUiStore()

const allSelected = computed(
  () => filters.filtered.length > 0 && filters.filtered.every((d) => selection.has(d.serial))
)

function toggleSelectAll(): void {
  if (allSelected.value) selection.clear()
  else selection.set(filters.filtered.map((d) => d.serial))
}

function batch(action: BatchAction, confirm = false): void {
  void runBatchAction(action, selection.list, { confirm })
}

function toggleSync(): void {
  if (!sync.enabled && !selection.count) {
    ui.notify('屏幕同步:请先选择要同步的设备,然后在任意设备窗口里操作', 'error')
    return
  }
  sync.toggle()
  ui.notify(sync.enabled ? `屏幕同步已开启,${selection.count} 台设备跟随操作` : '屏幕同步已关闭')
}

function openPage(page: 'tasks' | 'scripts' | 'assistant'): void {
  void window.scrctl.windows.openPage(page)
}

const views: { mode: ViewMode; icon: string; title: string }[] = [
  { mode: 'large', icon: 'grid_view', title: '大图网格视图' },
  { mode: 'compact', icon: 'apps', title: '紧凑网格视图' },
  { mode: 'list', icon: 'format_list_bulleted', title: '列表详情视图' }
]

const groupButton =
  'flex items-center gap-1 px-3 py-1.5 rounded-md hover:bg-white/10 text-xs font-bold transition-colors text-slate-300'
const selectClass =
  'bg-white/5 border border-white/10 rounded-lg text-xs font-bold py-2 pl-3 pr-8 focus:ring-1 focus:ring-primary outline-none'
// the select's width follows its longest option, so cap it and clip long version labels
const osSelectClass = `${selectClass} min-w-0 max-w-36 truncate`
</script>

<template>
  <header class="glass-effect flex flex-col gap-4 border-b border-white/10 px-6 py-4">
    <div class="flex items-center gap-6">
      <div class="flex flex-col">
        <span class="mb-1 text-[10px] font-bold text-slate-500">基础控制</span>
        <div class="flex items-center gap-1.5 rounded-lg bg-white/5 p-1">
          <button :class="[groupButton, 'w-24 shrink-0 justify-center whitespace-nowrap']" @click="toggleSelectAll">
            <span class="material-symbols-outlined text-sm">{{ allSelected ? 'deselect' : 'check_box' }}</span>
            {{ allSelected ? '取消全选' : '全选' }}
          </button>
          <button :class="groupButton" @click="batch('reboot', true)">
            <span class="material-symbols-outlined text-sm">restart_alt</span> 重启
          </button>
          <button
            class="flex items-center gap-1 rounded-md px-3 py-1.5 text-xs font-bold text-red-400 transition-colors hover:bg-red-500/20"
            @click="batch('shutdown', true)"
          >
            <span class="material-symbols-outlined text-sm">power_settings_new</span> 关机
          </button>
        </div>
      </div>

      <div class="h-10 w-px bg-white/10"></div>

      <div class="flex flex-col">
        <span class="mb-1 text-[10px] font-bold text-slate-500">批量操作</span>
        <div class="flex items-center gap-1.5 rounded-lg bg-white/5 p-1">
          <button :class="groupButton" @click="batch('install')">
            <span class="material-symbols-outlined text-sm">download</span> 安装
          </button>
          <button :class="groupButton" @click="batch('uninstall')">
            <span class="material-symbols-outlined text-sm">delete_sweep</span> 卸载
          </button>
          <button :class="groupButton" @click="batch('clean', true)">
            <span class="material-symbols-outlined text-sm">cleaning_services</span> 清理
          </button>
          <button :class="groupButton" @click="batch('upload')">
            <span class="material-symbols-outlined text-sm">upload_file</span> 上传
          </button>
        </div>
      </div>

      <div class="h-10 w-px bg-white/10"></div>

      <div class="flex flex-col">
        <span class="mb-1 text-[10px] font-bold text-slate-500">高级功能</span>
        <div class="flex items-center gap-1.5 rounded-lg bg-white/5 p-1">
          <button
            class="flex items-center gap-1 rounded-md px-3 py-1.5 text-xs font-bold transition-colors"
            :class="
              sync.enabled
                ? 'bg-primary text-white shadow-lg shadow-primary/20'
                : 'text-slate-300 hover:bg-white/10'
            "
            :title="sync.enabled ? '点击关闭屏幕同步' : '开启后,在设备窗口里的操作会同步到所有已选设备'"
            @click="toggleSync"
          >
            <span class="material-symbols-outlined text-sm">sync_alt</span> 屏幕同步
          </button>
          <button :class="[groupButton, 'hover:text-white']" @click="openPage('tasks')">
            <span class="material-symbols-outlined text-sm text-blue-400">task_alt</span> 任务管理
          </button>
          <button :class="[groupButton, 'hover:text-white']" @click="openPage('scripts')">
            <span class="material-symbols-outlined text-sm text-blue-400">code</span> 脚本库
          </button>
          <button :class="[groupButton, 'hover:text-white']" @click="openPage('assistant')">
            <span class="material-symbols-outlined text-sm text-blue-400">auto_awesome</span> AI 助手
          </button>
        </div>
      </div>
    </div>

    <div class="flex items-center justify-between gap-4">
      <div class="relative flex-1">
        <span
          class="material-symbols-outlined absolute top-1/2 left-3 -translate-y-1/2 text-lg text-slate-500"
          >search</span
        >
        <input
          v-model="filters.search"
          class="w-full rounded-lg border border-white/10 bg-white/5 py-2 pr-4 pl-10 text-sm transition-all outline-none focus:bg-white/10 focus:ring-1 focus:ring-primary"
          placeholder="搜索设备ID、机型、序列号或连接方式..."
          type="text"
        />
      </div>

      <div class="flex items-center gap-2">
        <button
          class="flex items-center gap-1.5 rounded-lg border border-blue-500/20 bg-blue-500/10 px-3 py-2 text-xs font-bold text-blue-400 shadow-sm transition-all hover:bg-blue-500/20"
          @click="openPage('tasks')"
        >
          <span class="material-symbols-outlined text-base">playlist_play</span>
          <span>任务调度中心</span>
          <span class="rounded-full bg-blue-500/20 px-1.5 py-0.5 font-mono text-[10px] text-blue-300"
            >{{ tasks.runningCount }}运行中</span
          >
        </button>

        <select v-model="filters.selectionKey" :class="selectClass">
          <option value="all">当前分组: 所有分组</option>
          <option value="ungrouped">当前分组: 未分组设备</option>
          <option v-for="g in groups.groups" :key="g.id" :value="`g:${g.id}`">
            当前分组: {{ g.name }}
          </option>
        </select>

        <select v-model="filters.osVersion" :class="osSelectClass">
          <option value="all">系统版本: 全部</option>
          <option v-for="v in filters.osVersions" :key="v" :value="v">Android {{ v }}</option>
        </select>

        <select v-model="filters.status" :class="selectClass">
          <option value="all">状态: 全部</option>
          <option value="online">状态: 在线</option>
          <option value="offline">状态: 离线</option>
          <option value="abnormal">状态: 异常</option>
        </select>

        <div class="mx-1 h-4 w-px bg-white/10"></div>

        <div class="flex items-center rounded-lg border border-white/10 bg-white/5 p-1">
          <button
            v-for="v in views"
            :key="v.mode"
            :title="v.title"
            class="flex items-center justify-center rounded-md p-1.5 transition-colors"
            :class="
              filters.viewMode === v.mode
                ? 'bg-primary text-white shadow-lg shadow-primary/20'
                : 'text-slate-400 hover:bg-white/10 hover:text-white'
            "
            @click="filters.viewMode = v.mode"
          >
            <span class="material-symbols-outlined text-[18px]">{{ v.icon }}</span>
          </button>
        </div>
      </div>
    </div>
  </header>
</template>
