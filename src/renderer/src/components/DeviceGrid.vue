<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import DeviceTile from '@/components/DeviceTile.vue'
import { runBatchAction } from '@/services/actions'
import { useCompanionStore } from '@/stores/companion'
import { useFiltersStore } from '@/stores/filters'
import { useSelectionStore } from '@/stores/selection'
import { useTasksStore } from '@/stores/tasks'
import { useUiStore } from '@/stores/ui'
import { useGroupsStore } from '@/stores/groups'
import type { DeviceView } from '@/types'

const { t } = useI18n()
const filters = useFiltersStore()
const selection = useSelectionStore()
const tasks = useTasksStore()
const ui = useUiStore()
const groups = useGroupsStore()
const companion = useCompanionStore()

const compact = computed(() => filters.viewMode === 'compact')

const stateLabel = computed(() => ({
  online: t('device.stateOnline'),
  offline: t('device.stateOffline'),
  abnormal: t('device.stateAbnormal')
}))
const STATE_STYLE = {
  online: 'text-emerald-400 bg-emerald-500/10 border-emerald-500/20',
  offline: 'text-slate-400 bg-white/5 border-white/10',
  abnormal: 'text-red-400 bg-red-500/10 border-red-500/20'
} as const

function open(device: DeviceView): void {
  if (companion.isControlled(device.serial)) return
  void window.scrctl.windows.openPopout(device.serial)
}

async function reclaim(device: DeviceView): Promise<void> {
  if (!companion.isControlled(device.serial) || companion.isReclaiming(device.serial)) return
  try {
    await companion.reclaim(device.serial)
    void window.scrctl.windows.openPopout(device.serial)
  } catch (error) {
    ui.notify(error instanceof Error ? error.message : String(error), 'error')
  }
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
  return id ? (groups.byId.get(id)?.name ?? '-') : t('device.ungrouped')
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
        <span class="text-[11px] font-bold text-slate-600">{{ t('device.add') }}</span>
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
          <th class="py-2">{{ t('device.model') }}</th>
          <th class="py-2">{{ t('device.system') }}</th>
          <th class="py-2">{{ t('device.connection') }}</th>
          <th class="py-2">{{ t('device.state') }}</th>
          <th class="py-2">{{ t('device.group') }}</th>
          <th class="py-2">{{ t('device.task') }}</th>
          <th class="py-2 pr-2 text-right">{{ t('device.actions') }}</th>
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
              stateLabel[d.state]
            }}</span>
          </td>
          <td class="py-2.5 text-slate-400">{{ groupName(d.serial) }}</td>
          <td class="py-2.5 text-slate-400">{{ tasks.taskOf(d.serial) ?? '-' }}</td>
          <td class="py-2.5 pr-2 text-right" @click.stop>
            <button
              v-if="d.state === 'online' && companion.isControlled(d.serial)"
              class="inline-flex items-center gap-1 rounded-md bg-amber-400 px-2.5 py-1 text-[11px] font-bold text-slate-900 hover:bg-amber-300 disabled:opacity-60"
              :disabled="companion.isReclaiming(d.serial)"
              @click="reclaim(d)"
            >
              <span class="material-symbols-outlined text-sm leading-none">phonelink_erase</span>
              {{
                companion.isReclaiming(d.serial) ? t('device.companionReclaiming') : t('device.companionReclaim')
              }}
            </button>
            <button
              v-else-if="d.state === 'online'"
              class="rounded-md bg-primary px-2.5 py-1 text-[11px] font-bold text-white hover:bg-blue-700"
              @click="open(d)"
            >
              {{ t('device.open') }}
            </button>
            <button
              v-else
              class="rounded-md bg-red-500/80 px-2.5 py-1 text-[11px] font-bold text-white hover:bg-red-600"
              @click="runBatchAction('reconnect', [d.serial])"
            >
              {{ t('device.reconnect') }}
            </button>
          </td>
        </tr>
      </tbody>
    </table>

    <p
      v-if="!filters.filtered.length"
      class="mt-16 text-center text-sm text-slate-500"
    >
      {{ t('device.empty') }}
    </p>
  </div>
</template>
