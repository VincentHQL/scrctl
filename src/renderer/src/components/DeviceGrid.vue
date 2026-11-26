<script setup lang="ts">
import { computed } from 'vue'
import DeviceTile from './DeviceTile.vue'
import { removeOfflineDevice, runBatchAction } from '@/services/actions'
import { useFiltersStore } from '@/stores/filters'
import { useSelectionStore } from '@/stores/selection'
import { useTasksStore } from '@/stores/tasks'
import { useUiStore } from '@/stores/ui'
import { useGroupsStore } from '@/stores/groups'
import type { DeviceView } from '@/types'

const filters = useFiltersStore()
const selection = useSelectionStore()
const tasks = useTasksStore()
const ui = useUiStore()
const groups = useGroupsStore()

const compact = computed(() => filters.viewMode === 'compact')

const STATE_LABEL = { online: '在线', offline: '离线', abnormal: '异常' } as const
const STATE_STYLE = {
  online: 'text-emerald-400 bg-emerald-500/10 border-emerald-500/20',
  offline: 'text-slate-400 bg-white/5 border-white/10',
  abnormal: 'text-red-400 bg-red-500/10 border-red-500/20'
} as const

function open(device: DeviceView): void {
  void window.scrctl.windows.openPopout(device.serial)
}

const allSelected = computed(
  () => filters.filtered.length > 0 && filters.filtered.every((d) => selection.has(d.serial))
)

function toggleAll(): void {
  if (allSelected.value) selection.clear()
  else selection.set(filters.filtered.map((d) => d.serial))
}

function groupName(serial: string): string {
  const id = groups.groupOf(serial)
  return id ? (groups.byId.get(id)?.name ?? '-') : '未分组'
}
</script>

<template>
  <div class="custom-scrollbar flex-1 overflow-y-auto p-6">
    <!-- grid views -->
    <div v-if="filters.viewMode !== 'list'" class="device-grid" :class="{ compact }">
      <DeviceTile v-for="d in filters.filtered" :key="d.serial" :device="d" :compact="compact" />
      <button
        class="group relative flex aspect-[9/16] cursor-pointer flex-col items-center justify-center overflow-hidden rounded-xl border border-dashed border-white/5 bg-slate-900/50 transition-colors hover:bg-white/5"
        @click="ui.addDeviceOpen = true"
      >
        <span class="material-symbols-outlined mb-2 text-3xl text-slate-700">add_circle</span>
        <span class="text-[11px] font-bold text-slate-600">添加设备</span>
      </button>
    </div>

    <!-- list view: no streams are opened here -->
    <table v-else class="w-full text-left text-xs">
      <thead class="text-[10px] font-bold tracking-wider text-slate-500 uppercase">
        <tr class="border-b border-white/10">
          <th class="w-10 py-2 pl-2">
            <input type="checkbox" class="rounded border-white/20 bg-white/5" :checked="allSelected" @change="toggleAll" />
          </th>
          <th class="py-2">ID</th>
          <th class="py-2">机型</th>
          <th class="py-2">系统</th>
          <th class="py-2">连接</th>
          <th class="py-2">状态</th>
          <th class="py-2">分组</th>
          <th class="py-2">任务</th>
          <th class="py-2 pr-2 text-right">操作</th>
        </tr>
      </thead>
      <tbody>
        <tr
          v-for="d in filters.filtered"
          :key="d.serial"
          class="cursor-pointer border-b border-white/5 transition-colors hover:bg-white/5"
          :class="{ 'bg-primary/10': selection.has(d.serial) }"
          @click="selection.toggle(d.serial)"
          @dblclick="open(d)"
        >
          <td class="py-2.5 pl-2" @click.stop>
            <input
              type="checkbox"
              class="rounded border-white/20 bg-white/5"
              :checked="selection.has(d.serial)"
              @change="selection.toggle(d.serial)"
            />
          </td>
          <td class="py-2.5 font-mono font-bold">{{ d.number }}</td>
          <td class="py-2.5 font-semibold text-slate-100">{{ d.model }}</td>
          <td class="py-2.5 font-mono text-slate-300">{{ d.androidVersion ? `Android ${d.androidVersion}` : '-' }}</td>
          <td class="py-2.5 font-mono text-slate-400">{{ d.connection === 'wifi' ? 'Wi-Fi' : 'USB' }}</td>
          <td class="py-2.5">
            <span class="rounded border px-1.5 py-0.5 text-[10px] font-bold" :class="STATE_STYLE[d.state]">{{
              STATE_LABEL[d.state]
            }}</span>
          </td>
          <td class="py-2.5 text-slate-400">{{ groupName(d.serial) }}</td>
          <td class="py-2.5 text-slate-400">{{ tasks.taskOf(d.serial) ?? '-' }}</td>
          <td class="py-2.5 pr-2 text-right" @click.stop>
            <button
              v-if="d.state === 'online'"
              class="rounded-md bg-primary px-2.5 py-1 text-[11px] font-bold text-white hover:bg-blue-700"
              @click="open(d)"
            >
              打开
            </button>
            <span v-else class="inline-flex justify-end gap-1.5">
              <button
                class="rounded-md bg-red-500/80 px-2.5 py-1 text-[11px] font-bold text-white hover:bg-red-600"
                @click="runBatchAction('reconnect', [d.serial])"
              >
                重连
              </button>
              <button
                v-if="d.state === 'offline'"
                class="rounded-md border border-white/15 bg-white/5 px-2.5 py-1 text-[11px] font-bold text-slate-200 hover:bg-red-500/80 hover:text-white"
                @click="removeOfflineDevice(d.serial)"
              >
                删除
              </button>
            </span>
          </td>
        </tr>
      </tbody>
    </table>

    <p
      v-if="!filters.filtered.length"
      class="mt-16 text-center text-sm text-slate-500"
    >
      没有符合条件的设备。用 USB 连接设备并开启 USB 调试,或点击「添加设备」连接无线设备。
    </p>
  </div>
</template>
