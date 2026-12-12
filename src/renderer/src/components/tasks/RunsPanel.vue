<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { isTaskRunActive, type TaskRunView, type TaskView } from '@shared/types'
import { durationText, hm, RUN_STATE, runStateText } from '@/services/taskFormat'
import { useNow } from '@/services/useNow'
import { useDevicesStore } from '@/stores/devices'
import { useTasksStore } from '@/stores/tasks'
import { useUiStore } from '@/stores/ui'
import SplitHandle from '@/components/studio/SplitHandle.vue'
import LogPanel from '@/components/tasks/LogPanel.vue'

const props = defineProps<{ task: TaskView }>()

const { t } = useI18n()
const tasks = useTasksStore()
const devices = useDevicesStore()
const ui = useUiStore()
const now = useNow()

const checked = ref<Set<string>>(new Set())

/** the log stays at least this tall, and the run list keeps at least this much room */
const LOG_MIN = 120
const RUNS_MIN = 140
const runsBox = ref<HTMLElement | null>(null)

function resizeLog(delta: number): void {
  const room = (runsBox.value?.clientHeight ?? 0) + tasks.layout.log
  const max = room - RUNS_MIN
  tasks.layout.log = Math.max(LOG_MIN, Math.min(tasks.layout.log - delta, Math.max(LOG_MIN, max)))
}
const focusSerial = ref<string | null>(null)
watch(
  () => props.task.id,
  () => {
    checked.value = new Set()
    focusSerial.value = null
  }
)

const runs = computed<TaskRunView[]>(() => {
  const order = (serial: string): number => devices.bySerial.get(serial)?.number ?? Number.MAX_SAFE_INTEGER
  return [...tasks.runsOf(props.task.id)].sort((a, b) => order(a.serial) - order(b.serial) || a.serial.localeCompare(b.serial))
})

// forget selections of runs that were cleared
watch(runs, (list) => {
  const serials = new Set(list.map((r) => r.serial))
  checked.value = new Set([...checked.value].filter((s) => serials.has(s)))
  if (focusSerial.value && !serials.has(focusSerial.value)) focusSerial.value = null
})

const summary = computed(() => {
  const count = (...states: TaskRunView['state'][]): number => runs.value.filter((r) => states.includes(r.state)).length
  return [
    { key: 'running' as const, label: t('tasks.runState.running'), value: count('running', 'preparing') },
    { key: 'pending' as const, label: t('tasks.runs.queued'), value: count('pending') },
    { key: 'succeeded' as const, label: t('tasks.runState.succeeded'), value: count('succeeded') },
    { key: 'failed' as const, label: t('tasks.runState.failed'), value: count('failed') },
    { key: 'stopped' as const, label: t('tasks.runState.stopped'), value: count('stopped') }
  ]
})
const failedCount = computed(() => runs.value.filter((r) => r.state === 'failed').length)
const allChecked = computed(() => runs.value.length > 0 && checked.value.size === runs.value.length)

function toggleAll(on: boolean): void {
  checked.value = on ? new Set(runs.value.map((r) => r.serial)) : new Set()
}

function toggle(serial: string, on: boolean): void {
  const next = new Set(checked.value)
  if (on) next.add(serial)
  else next.delete(serial)
  checked.value = next
}

async function stopChecked(): Promise<void> {
  await tasks.stop(props.task.id, [...checked.value])
  checked.value = new Set()
}

async function clearFinished(): Promise<void> {
  const finished = runs.value.filter((r) => !isTaskRunActive(r.state)).length
  if (!finished) return
  if (await ui.confirm(t('tasks.runs.clearTitle'), t('tasks.runs.clearMessage', { n: finished }, finished))) await tasks.clearFinished(props.task.id)
}

function openDevice(serial: string): void {
  void window.scrctl.windows.openPopout(serial)
}

function rerun(run: TaskRunView): void {
  void tasks.run(props.task.id, [run.serial])
}

const pillBase = 'flex items-center gap-1 rounded-md px-2.5 py-1.5 text-slate-400 transition-colors hover:bg-white/5 disabled:pointer-events-none disabled:opacity-40'
</script>

<template>
  <div v-if="!runs.length" class="m-auto flex flex-col items-center gap-3 text-center">
    <span class="material-symbols-outlined text-5xl text-slate-700">rocket_launch</span>
    <p class="text-sm font-bold text-slate-300">{{ t('tasks.runs.empty') }}</p>
    <p class="max-w-xs text-xs leading-relaxed text-slate-500">
      <template v-if="task.nextRunAt">{{ t('tasks.runs.emptyScheduled') }}</template>
      <template v-else>{{ t('tasks.runs.emptyManual') }}</template>
    </p>
  </div>

  <div v-else class="flex min-h-0 flex-1 flex-col">
    <div class="flex shrink-0 items-center justify-between gap-3 px-5 py-2.5 whitespace-nowrap">
      <div class="flex items-center gap-1.5 text-[11px]">
        <span
          v-for="item in summary"
          :key="item.key"
          class="flex items-center gap-1 rounded-md border px-2 py-1 font-bold"
          :class="[RUN_STATE[item.key].badge, item.value ? '' : 'opacity-40']"
        >
          {{ item.label }}<span class="font-code">{{ item.value }}</span>
        </span>
      </div>
      <div class="flex items-center gap-1.5 text-[11px] font-bold">
        <button :class="[pillBase, 'hover:text-red-400']" :disabled="!checked.size" @click="stopChecked">
          <span class="material-symbols-outlined text-sm">stop</span>{{ t('tasks.runs.stopChecked') }}{{ checked.size ? ` (${checked.size})` : '' }}
        </button>
        <button :class="[pillBase, 'hover:text-amber-400']" :disabled="!failedCount" @click="tasks.retryFailed(task.id)">
          <span class="material-symbols-outlined text-sm">replay</span>{{ t('tasks.runs.retryFailed') }} ({{ failedCount }})
        </button>
        <button :class="[pillBase, 'hover:text-white']" @click="clearFinished">
          <span class="material-symbols-outlined text-sm">cleaning_services</span>{{ t('tasks.runs.clearFinished') }}
        </button>
      </div>
    </div>

    <div ref="runsBox" class="custom-scrollbar min-h-0 flex-1 overflow-auto border-y border-white/5">
      <table class="w-full text-left text-xs whitespace-nowrap">
        <thead class="sticky top-0 z-10 bg-background-dark text-[10px] font-bold tracking-wider text-slate-500 uppercase">
          <tr>
            <th class="w-9 py-2 pl-5">
              <input
                type="checkbox"
                class="h-3.5 w-3.5 rounded border-white/20 bg-white/5 text-primary focus:ring-0"
                :checked="allChecked"
                @change="toggleAll(($event.target as HTMLInputElement).checked)"
              />
            </th>
            <th class="py-2">{{ t('tasks.runs.device') }}</th>
            <th class="py-2">{{ t('tasks.runs.state') }}</th>
            <th class="w-40 py-2">{{ t('tasks.runs.progress') }}</th>
            <th class="py-2">{{ t('tasks.runs.start') }}</th>
            <th class="py-2">{{ t('tasks.runs.elapsed') }}</th>
            <th class="py-2">{{ t('tasks.history.result') }}</th>
            <th class="w-16 py-2 pr-5"></th>
          </tr>
        </thead>
        <tbody>
          <tr
            v-for="run in runs"
            :key="run.serial"
            class="cursor-pointer border-t border-white/5 transition-colors"
            :class="focusSerial === run.serial ? 'bg-primary/10' : 'hover:bg-white/[0.04]'"
            @click="focusSerial = focusSerial === run.serial ? null : run.serial"
          >
            <td class="py-2 pl-5" @click.stop>
              <input
                type="checkbox"
                class="h-3.5 w-3.5 rounded border-white/20 bg-white/5 text-primary focus:ring-0"
                :checked="checked.has(run.serial)"
                @change="toggle(run.serial, ($event.target as HTMLInputElement).checked)"
              />
            </td>
            <td class="py-2">
              <div class="font-semibold text-slate-200">{{ tasks.deviceLabel(run.serial).name }}</div>
              <div class="font-code text-[10px] text-slate-500">
                {{ tasks.deviceLabel(run.serial).number !== null ? `#${tasks.deviceLabel(run.serial).number}` : run.serial }}
              </div>
            </td>
            <td class="py-2">
              <span class="inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[10px] font-bold" :class="RUN_STATE[run.state].badge">
                <span class="material-symbols-outlined text-xs">{{ RUN_STATE[run.state].icon }}</span>{{ runStateText(run.state) }}
              </span>
              <span v-if="run.attempt > 1" class="ml-1 font-code text-[10px] text-slate-500" 
                :title="t('tasks.runs.attempts')"
              >×{{ run.attempt }}</span>
            </td>
            <td class="py-2 pr-4">
              <div class="flex items-center gap-2">
                <div class="h-1 flex-1 overflow-hidden rounded-full bg-white/10">
                  <div
                    class="h-full rounded-full transition-all"
                    :class="[RUN_STATE[run.state].bar, run.state === 'running' ? 'bar-run' : '']"
                    :style="{ width: `${run.progress}%` }"
                  ></div>
                </div>
                <span class="w-8 text-right font-code text-[10px] text-slate-500">{{ run.progress }}%</span>
              </div>
            </td>
            <td class="py-2 font-code text-[11px] text-slate-400">{{ run.startedAt ? hm(new Date(run.startedAt)) : '-' }}</td>
            <td class="py-2 font-code text-[11px] text-slate-400">{{ durationText(run.startedAt, run.finishedAt, now) }}</td>
            <td class="max-w-[180px] truncate py-2 text-slate-400" :title="run.result">{{ run.result || '-' }}</td>
            <td class="py-2 pr-5">
              <div class="flex justify-end gap-0.5" @click.stop>
                <button
                  v-if="isTaskRunActive(run.state)"
                  class="rounded p-1 text-slate-500 hover:bg-red-500/10 hover:text-red-400"
                  :title="t('tasks.runs.stop')"
                  @click="tasks.stop(task.id, [run.serial])"
                >
                  <span class="material-symbols-outlined text-base">stop</span>
                </button>
                <button v-else class="rounded p-1 text-slate-500 hover:bg-white/10 hover:text-emerald-400" :title="t('tasks.runs.rerun')" @click="rerun(run)">
                  <span class="material-symbols-outlined text-base">replay</span>
                </button>
                <button
                  class="rounded p-1 text-slate-500 hover:bg-white/10 hover:text-white"
                  :title="t('tasks.runs.openDevice')"
                  @click="openDevice(run.serial)"
                >
                  <span class="material-symbols-outlined text-base">open_in_new</span>
                </button>
              </div>
            </td>
          </tr>
        </tbody>
      </table>
    </div>

    <div class="flex min-h-0 shrink-0 flex-col" :style="{ height: tasks.layout.log + 'px' }">
      <SplitHandle direction="y" @drag="resizeLog" @reset="tasks.resetLayout('log')" />
      <LogPanel class="min-h-0 flex-1" :task-id="task.id" :serial="focusSerial" @focus="focusSerial = $event" />
    </div>
  </div>
</template>
