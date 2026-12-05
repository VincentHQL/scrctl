<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import type { TaskLogLevel, TaskLogLine } from '@shared/types'
import { hms } from '@/services/taskFormat'
import { useDevicesStore } from '@/stores/devices'
import { useTasksStore } from '@/stores/tasks'

const props = defineProps<{ taskId: string; serial: string | null }>()
const emit = defineEmits<{ focus: [serial: string | null] }>()

const { t } = useI18n()
const tasks = useTasksStore()
const devices = useDevicesStore()

interface Row {
  serial: string
  line: TaskLogLine
}

const MAX_ROWS = 5000
const VISIBLE_ROWS = 1500

const rows = ref<Row[]>([])
const level = ref<'all' | 'warn' | 'error'>('all')
const query = ref('')
const follow = ref(true)
const box = ref<HTMLElement | null>(null)

async function reload(): Promise<void> {
  const id = props.taskId
  const loaded = await window.scrctl.tasks.logs(id)
  if (id === props.taskId) rows.value = loaded
}

let unsubscribe: (() => void) | null = null
onMounted(() => {
  void reload()
  unsubscribe = window.scrctl.tasks.onLog((event) => {
    if (event.taskId !== props.taskId) return
    rows.value.push({ serial: event.serial, line: event.line })
    if (rows.value.length > MAX_ROWS) rows.value.splice(0, rows.value.length - MAX_ROWS)
  })
})
onUnmounted(() => unsubscribe?.())

// a new start of a device replaces its old log in the engine, so the list is loaded again
const generation = computed(() =>
  tasks
    .runsOf(props.taskId)
    .map((r) => `${r.serial}:${r.batchId}`)
    .join(',')
)
watch(() => [props.taskId, generation.value], () => void reload())

/** devices that have a run or a log line for this task, ordered by device number */
const deviceOptions = computed(() => {
  const set = new Set<string>()
  for (const run of tasks.runsOf(props.taskId)) set.add(run.serial)
  for (const row of rows.value) set.add(row.serial)
  const order = (serial: string): number => devices.bySerial.get(serial)?.number ?? Number.MAX_SAFE_INTEGER
  return [...set].sort((a, b) => order(a) - order(b) || a.localeCompare(b))
})

const visible = computed(() => {
  const q = query.value.trim()
  const out = rows.value.filter(({ serial, line }) => {
    if (props.serial && serial !== props.serial) return false
    if (level.value === 'warn' && line.level !== 'w' && line.level !== 'e') return false
    if (level.value === 'error' && line.level !== 'e') return false
    return !q || line.text.includes(q)
  })
  return out.slice(-VISIBLE_ROWS)
})

watch(
  () => visible.value.length,
  async () => {
    if (!follow.value) return
    await nextTick()
    if (box.value) box.value.scrollTop = box.value.scrollHeight
  }
)

function onScroll(): void {
  const el = box.value
  if (el && !follow.value && el.scrollTop + el.clientHeight >= el.scrollHeight - 4) follow.value = true
}

const LEVEL_CLASS: Record<TaskLogLevel, string> = { sys: 'text-slate-600', i: 'text-slate-300', w: 'text-amber-300', e: 'text-red-400' }
const LEVEL_TAG: Record<TaskLogLevel, string> = { sys: '--', i: 'I', w: 'W', e: 'E' }

function numberOf(serial: string): string {
  const d = tasks.deviceLabel(serial)
  return d.number !== null ? `#${d.number}` : serial
}

function deviceOptionLabel(serial: string): string {
  const d = tasks.deviceLabel(serial)
  return d.number !== null ? `#${d.number} ${d.name}` : d.name
}

function onDeviceFilter(value: string): void {
  emit('focus', value || null)
}
</script>

<template>
  <div class="flex min-h-0 flex-1 flex-col bg-[#080B14]">
    <div class="flex shrink-0 items-center justify-between gap-3 border-b border-white/5 px-5 py-2 whitespace-nowrap">
      <div class="flex min-w-0 items-center gap-3">
        <span class="flex items-center gap-1.5 text-[11px] font-bold tracking-wider text-slate-500 uppercase">
          <span class="material-symbols-outlined text-base">terminal</span>{{ t('tasks.log.title') }}
        </span>
        <div class="relative min-w-0">
          <span class="material-symbols-outlined pointer-events-none absolute top-1/2 left-1.5 -translate-y-1/2 text-sm text-slate-500">smartphone</span>
          <select
            class="max-w-[11rem] truncate rounded-md border border-white/10 bg-white/5 py-1 pr-6 pl-6 text-[11px] text-slate-200 outline-none focus:ring-1 focus:ring-primary"
            :value="serial ?? ''"
            :title="t('tasks.log.deviceFilter')"
            @change="onDeviceFilter(($event.target as HTMLSelectElement).value)"
          >
            <option value="">{{ t('tasks.log.allDevices') }}</option>
            <option v-for="s in deviceOptions" :key="s" :value="s">{{ deviceOptionLabel(s) }}</option>
          </select>
        </div>
      </div>
      <div class="flex items-center gap-2 text-[11px]">
        <div class="flex items-center gap-0.5 rounded-md bg-white/5 p-0.5 font-bold">
          <button
            v-for="item in [
              { key: 'all', label: t('tasks.log.levelAll') },
              { key: 'warn', label: t('tasks.log.levelWarn') },
              { key: 'error', label: t('tasks.log.levelError') }
            ] as const"
            :key="item.key"
            class="rounded px-2 py-0.5"
            :class="level === item.key ? 'bg-white/15 text-white' : 'text-slate-500 hover:text-slate-300'"
            @click="level = item.key"
          >
            {{ item.label }}
          </button>
        </div>
        <div class="relative">
          <span class="material-symbols-outlined absolute top-1/2 left-1.5 -translate-y-1/2 text-sm text-slate-500">search</span>
          <input
            v-model="query"
            :placeholder="t('tasks.log.filter')"
            class="w-32 rounded-md border border-white/10 bg-white/5 py-1 pr-2 pl-6 text-[11px] text-white placeholder-slate-500 outline-none focus:ring-1 focus:ring-primary"
          />
        </div>
        <button
          class="flex items-center gap-1 rounded-md px-2 py-1 font-bold hover:bg-white/5"
          :class="follow ? 'text-blue-400' : 'text-slate-500'"
          :title="t('tasks.log.followTitle')"
          @click="follow = !follow"
        >
          <span class="material-symbols-outlined text-sm">vertical_align_bottom</span>{{ t('tasks.log.follow') }}
        </button>
        <button
          class="flex items-center gap-1 rounded-md px-2 py-1 font-bold text-slate-400 hover:bg-white/5 hover:text-white"
          @click="tasks.exportLog(taskId, serial ?? undefined)"
        >
          <span class="material-symbols-outlined text-sm">download</span>{{ t('tasks.log.export') }}
        </button>
      </div>
    </div>
    <div ref="box" class="custom-scrollbar min-h-0 flex-1 overflow-auto px-5 py-2 font-code text-[11px] leading-5 select-text" @scroll="onScroll">
      <div v-for="(row, i) in visible" :key="i" class="flex gap-3" :class="LEVEL_CLASS[row.line.level]">
        <span class="shrink-0 text-slate-600">{{ hms(row.line.time) }}</span>
        <span v-if="!serial" class="w-12 shrink-0 text-slate-500">{{ numberOf(row.serial) }}</span>
        <span class="w-3 shrink-0 font-bold">{{ LEVEL_TAG[row.line.level] }}</span>
        <span class="break-all">{{ row.line.text }}</span>
      </div>
      <p v-if="!visible.length" class="py-6 text-center text-slate-600">{{ t('tasks.log.empty') }}</p>
    </div>
  </div>
</template>
