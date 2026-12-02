<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import type { BatchAction } from '@shared/types'
import { removeOfflineDevices, runBatchAction } from '@/services/actions'
import { useFiltersStore } from '@/stores/filters'
import { useGroupsStore } from '@/stores/groups'
import { useSelectionStore } from '@/stores/selection'
import { useSyncStore } from '@/stores/sync'
import { useTasksStore } from '@/stores/tasks'
import { useUiStore } from '@/stores/ui'
import type { ViewMode } from '@/types'

const { t } = useI18n()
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
    ui.notify(t('toolbar.syncNeedSelection'), 'error')
    return
  }
  sync.toggle()
  ui.notify(sync.enabled ? t('toolbar.syncOn', { n: selection.count }, selection.count) : t('toolbar.syncOff'))
}

function openPage(page: 'tasks' | 'scripts'): void {
  void window.scrctl.windows.openPage(page)
}

const views = computed<{ mode: ViewMode; icon: string; title: string }[]>(() => [
  { mode: 'large', icon: 'grid_view', title: t('toolbar.viewLarge') },
  { mode: 'compact', icon: 'apps', title: t('toolbar.viewCompact') },
  { mode: 'list', icon: 'format_list_bulleted', title: t('toolbar.viewList') }
])

const groupButton =
  'flex shrink-0 items-center gap-1 whitespace-nowrap px-2.5 py-1.5 rounded-md hover:bg-white/10 text-xs font-bold transition-colors text-slate-300'
const selectClass =
  'shrink-0 bg-white/5 border border-white/10 rounded-lg text-xs font-bold py-2 pl-3 pr-8 text-white focus:ring-1 focus:ring-primary outline-none'
// the select's width follows its longest option, so cap it and clip long version labels
const osSelectClass = `${selectClass} min-w-0 max-w-36 truncate`
// group names are user defined, keep the width of the select (and so the toolbar) bounded
const groupSelectClass = `${selectClass} min-w-0 max-w-48 truncate`
</script>

<template>
  <header class="glass-effect flex flex-col gap-4 border-b border-white/10 px-6 py-4">
    <div class="flex items-center gap-4">
      <div class="flex shrink-0 flex-col">
        <span class="mb-1 text-[10px] font-bold text-slate-500">{{ t('toolbar.basic') }}</span>
        <div class="flex items-center gap-1.5 rounded-lg bg-white/5 p-1 whitespace-nowrap">
          <button :class="[groupButton, 'w-24 shrink-0 justify-center whitespace-nowrap']" @click="toggleSelectAll">
            <span class="material-symbols-outlined text-sm">{{ allSelected ? 'deselect' : 'check_box' }}</span>
            {{ allSelected ? t('toolbar.deselectAll') : t('toolbar.selectAll') }}
          </button>
          <button :class="groupButton" @click="batch('reboot', true)">
            <span class="material-symbols-outlined text-sm">restart_alt</span> {{ t('toolbar.reboot') }}
          </button>
          <button :class="groupButton" :title="t('toolbar.reconnectTitle')" @click="batch('reconnect', true)">
            <span class="material-symbols-outlined text-sm">sync</span> {{ t('toolbar.reconnect') }}
          </button>
          <button :class="groupButton" :title="t('toolbar.disconnectTitle')" @click="batch('disconnect', true)">
            <span class="material-symbols-outlined text-sm">link_off</span> {{ t('toolbar.disconnect') }}
          </button>
          <button
            :class="groupButton"
            :title="t('toolbar.deleteTitle')"
            @click="removeOfflineDevices(selection.list)"
          >
            <span class="material-symbols-outlined text-sm">delete</span> {{ t('toolbar.delete') }}
          </button>
          <button
            class="flex shrink-0 items-center gap-1 whitespace-nowrap rounded-md px-2.5 py-1.5 text-xs font-bold text-red-400 transition-colors hover:bg-red-500/20"
            @click="batch('shutdown', true)"
          >
            <span class="material-symbols-outlined text-sm">power_settings_new</span> {{ t('toolbar.shutdown') }}
          </button>
        </div>
      </div>

      <div class="h-10 w-px shrink-0 bg-white/10"></div>

      <div class="flex shrink-0 flex-col">
        <span class="mb-1 text-[10px] font-bold text-slate-500">{{ t('toolbar.bulk') }}</span>
        <div class="flex items-center gap-1.5 rounded-lg bg-white/5 p-1 whitespace-nowrap">
          <button :class="groupButton" @click="batch('install')">
            <span class="material-symbols-outlined text-sm">download</span> {{ t('toolbar.install') }}
          </button>
          <button :class="groupButton" @click="batch('uninstall')">
            <span class="material-symbols-outlined text-sm">delete_sweep</span> {{ t('toolbar.uninstall') }}
          </button>
          <button :class="groupButton" @click="batch('clean', true)">
            <span class="material-symbols-outlined text-sm">cleaning_services</span> {{ t('toolbar.clean') }}
          </button>
          <button :class="groupButton" @click="batch('upload')">
            <span class="material-symbols-outlined text-sm">upload_file</span> {{ t('toolbar.upload') }}
          </button>
        </div>
      </div>

      <div class="h-10 w-px shrink-0 bg-white/10"></div>

      <div class="flex shrink-0 flex-col">
        <span class="mb-1 text-[10px] font-bold text-slate-500">{{ t('toolbar.advanced') }}</span>
        <div class="flex items-center gap-1.5 rounded-lg bg-white/5 p-1 whitespace-nowrap">
          <button
            class="flex shrink-0 items-center gap-1 whitespace-nowrap rounded-md px-2.5 py-1.5 text-xs font-bold transition-colors"
            :class="
              sync.enabled
                ? 'bg-primary text-white shadow-lg shadow-primary/20'
                : 'text-slate-300 hover:bg-white/10'
            "
            :title="sync.enabled ? t('toolbar.syncTitleOn') : t('toolbar.syncTitleOff')"
            @click="toggleSync"
          >
            <span class="material-symbols-outlined text-sm">sync_alt</span> {{ t('toolbar.sync') }}
          </button>
          <button :class="[groupButton, 'hover:text-white']" @click="openPage('tasks')">
            <span class="material-symbols-outlined text-sm text-blue-400">task_alt</span> {{ t('toolbar.tasks') }}
          </button>
          <button :class="[groupButton, 'hover:text-white']" @click="openPage('scripts')">
            <span class="material-symbols-outlined text-sm text-blue-400">code</span> {{ t('toolbar.scripts') }}
          </button>
        </div>
      </div>
    </div>

    <div class="flex items-center justify-between gap-4">
      <div class="relative min-w-40 flex-1">
        <span
          class="material-symbols-outlined absolute top-1/2 left-3 -translate-y-1/2 text-lg text-slate-500"
          >search</span
        >
        <input
          v-model="filters.search"
          class="w-full rounded-lg border border-white/10 bg-white/5 py-2 pr-4 pl-10 text-sm text-white placeholder-slate-500 transition-all outline-none focus:bg-white/10 focus:ring-1 focus:ring-primary"
          :placeholder="t('toolbar.searchPlaceholder')"
          type="text"
        />
      </div>

      <div class="flex items-center gap-2">
        <button
          class="flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border border-blue-500/20 bg-blue-500/10 px-3 py-2 text-xs font-bold text-blue-400 shadow-sm transition-all hover:bg-blue-500/20"
          @click="openPage('tasks')"
        >
          <span class="material-symbols-outlined text-base">playlist_play</span>
          <span>{{ t('toolbar.taskCenter') }}</span>
          <span class="rounded-full bg-blue-500/20 px-1.5 py-0.5 font-mono text-[10px] text-blue-300"
            >{{ t('toolbar.runningCount', { n: tasks.runningCount }) }}</span
          >
        </button>

        <select v-model="filters.selectionKey" :class="groupSelectClass">
          <option value="all">{{ t('toolbar.groupAll') }}</option>
          <option value="ungrouped">{{ t('toolbar.groupUngrouped') }}</option>
          <option v-for="g in groups.groups" :key="g.id" :value="`g:${g.id}`">
            {{ t('toolbar.groupNamed', { name: g.name }) }}
          </option>
        </select>

        <select v-model="filters.osVersion" :class="osSelectClass">
          <option value="all">{{ t('toolbar.osAll') }}</option>
          <option v-for="v in filters.osVersions" :key="v" :value="v">Android {{ v }}</option>
        </select>

        <select v-model="filters.status" :class="selectClass">
          <option value="all">{{ t('toolbar.statusAll') }}</option>
          <option value="online">{{ t('toolbar.statusOnline') }}</option>
          <option value="offline">{{ t('toolbar.statusOffline') }}</option>
          <option value="abnormal">{{ t('toolbar.statusAbnormal') }}</option>
        </select>

        <div class="mx-1 h-4 w-px bg-white/10"></div>

        <div class="flex shrink-0 items-center rounded-lg border border-white/10 bg-white/5 p-1">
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
