<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { scheduleText } from '@shared/schedule'
import { whenText } from '@/services/taskFormat'
import { useTasksStore } from '@/stores/tasks'
import { useUiStore } from '@/stores/ui'
import ConfigPanel from '@/components/tasks/ConfigPanel.vue'
import HistoryPanel from '@/components/tasks/HistoryPanel.vue'
import RunsPanel from '@/components/tasks/RunsPanel.vue'

const props = defineProps<{ taskId: string | null }>()
const emit = defineEmits<{ edit: [id: string]; create: []; duplicated: [id: string] }>()

const { t } = useI18n()
const tasks = useTasksStore()
const ui = useUiStore()

type Tab = 'runs' | 'history' | 'config'
const tabs = computed<{ key: Tab; label: string; icon: string }[]>(() => [
  { key: 'runs', label: t('tasks.detail.tabRuns'), icon: 'devices' },
  { key: 'history', label: t('tasks.detail.tabHistory'), icon: 'history' },
  { key: 'config', label: t('tasks.detail.tabConfig'), icon: 'tune' }
])
const tab = ref<Tab>('runs')
watch(() => props.taskId, () => (tab.value = 'runs'))

const task = computed(() => (props.taskId ? (tasks.tasksById.get(props.taskId) ?? null) : null))
const active = computed(() => (task.value ? tasks.activeCount(task.value.id) : 0))
const timeoutLabel = computed(() => {
  const seconds = task.value?.timeoutSeconds ?? 0
  if (!seconds) return t('tasks.detail.noTimeout')
  return seconds >= 60
    ? t('tasks.detail.timeoutMinutes', { n: Math.round(seconds / 60) }, Math.round(seconds / 60))
    : t('tasks.detail.timeoutSeconds', { n: seconds }, seconds)
})

const targetText = computed(() => {
  const current = task.value
  if (!current) return ''
  if (current.target.kind === 'devices') {
    return t('tasks.detail.targetDevices', { n: current.target.serials.length }, current.target.serials.length)
  }
  const group = tasks.groups[current.target.groupId]
  return group ? t('tasks.detail.targetGroup', { name: group.name, n: group.serials.length }, group.serials.length) : t('tasks.config.groupGone')
})

async function duplicate(): Promise<void> {
  if (!task.value) return
  const copy = await tasks.duplicate(task.value.id)
  if (copy) emit('duplicated', copy.id)
}

async function stop(): Promise<void> {
  if (!task.value) return
  if (await ui.confirm(t('tasks.detail.stopTitle'), t('tasks.detail.stopMessage', { name: task.value.name, n: active.value }, active.value))) await tasks.stop(task.value.id)
}
</script>

<template>
  <main class="flex min-w-0 flex-1 flex-col">
    <template v-if="task">
      <div class="flex shrink-0 items-center justify-between gap-4 border-b border-white/5 px-5 py-3.5">
        <div class="min-w-0">
          <div class="flex items-center gap-2">
            <h2 class="truncate text-base font-bold text-white">{{ task.name }}</h2>
            <span
              v-if="active"
              class="shrink-0 rounded-full border border-blue-500/20 bg-blue-500/10 px-2 py-0.5 text-[10px] font-bold text-blue-400"
              >{{ t('tasks.detail.runningCount', { n: active }, active) }}</span
            >
            <span v-else class="shrink-0 rounded-full border border-white/10 px-2 py-0.5 text-[10px] font-bold text-slate-500">{{ t('device.idle') }}</span>
          </div>
          <div class="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-slate-500">
            <span class="flex items-center gap-1"
              ><span class="material-symbols-outlined text-sm">code</span
              ><span class="font-code">{{ task.project }}/{{ task.entry }}</span></span
            >
            <span class="flex items-center gap-1"><span class="material-symbols-outlined text-sm">devices</span>{{ targetText }}</span>
            <span class="flex items-center gap-1"
              ><span class="material-symbols-outlined text-sm">schedule</span>{{ scheduleText(task.schedule)
              }}<template v-if="task.nextRunAt"> · {{ t('tasks.detail.next') }} {{ whenText(new Date(task.nextRunAt)) }}</template></span
            >
            <span class="flex items-center gap-1"
              ><span class="material-symbols-outlined text-sm">timer</span
              >{{ timeoutLabel }}</span
            >
          </div>
        </div>
        <div class="flex shrink-0 items-center gap-2">
          <button
            class="flex items-center gap-1 rounded-lg border border-white/10 px-3 py-1.5 text-xs font-bold text-slate-300 transition-colors hover:bg-white/5"
            @click="emit('edit', task.id)"
          >
            <span class="material-symbols-outlined text-base">edit</span>{{ t('tasks.detail.edit') }}
          </button>
          <button
            class="rounded-lg border border-white/10 p-1.5 text-slate-400 transition-colors hover:bg-white/5 hover:text-white"
            :title="t('tasks.detail.duplicate')"
            @click="duplicate"
          >
            <span class="material-symbols-outlined text-base">content_copy</span>
          </button>
          <button
            v-if="active"
            class="flex items-center gap-1 rounded-lg border border-red-500/20 bg-red-500/10 px-3.5 py-1.5 text-xs font-bold text-red-400 hover:bg-red-500/20"
            @click="stop"
          >
            <span class="material-symbols-outlined text-base">stop</span>{{ t('tasks.detail.stopAll') }}
          </button>
          <button
            v-else
            class="flex items-center gap-1 rounded-lg bg-accent-success px-3.5 py-1.5 text-xs font-bold text-white shadow-lg shadow-emerald-500/20 hover:bg-emerald-600"
            @click="tasks.run(task.id)"
          >
            <span class="material-symbols-outlined text-base">play_arrow</span>{{ t('tasks.detail.runNow') }}
          </button>
        </div>
      </div>

      <div
        v-if="!tasks.runner.available || tasks.runner.simulated"
        class="flex shrink-0 items-center gap-2 border-b px-5 py-2 text-[11px]"
        :class="tasks.runner.available ? 'border-blue-500/20 bg-blue-500/5 text-blue-300' : 'border-amber-500/20 bg-amber-500/5 text-amber-300'"
      >
        <span class="material-symbols-outlined text-base">{{ tasks.runner.available ? 'science' : 'warning' }}</span>
        {{ tasks.runner.message }}
      </div>

      <div class="flex shrink-0 items-center gap-1 border-b border-white/5 px-4">
        <button
          v-for="tb in tabs"
          :key="tb.key"
          class="-mb-px flex items-center gap-1.5 border-b-2 px-3 py-2.5 text-xs font-bold transition-colors"
          :class="tab === tb.key ? 'border-primary text-blue-400' : 'border-transparent text-slate-500 hover:text-slate-300'"
          @click="tab = tb.key"
        >
          <span class="material-symbols-outlined text-base">{{ tb.icon }}</span>{{ tb.label }}
        </button>
      </div>

      <div class="flex min-h-0 flex-1 flex-col">
        <RunsPanel v-if="tab === 'runs'" :task="task" />
        <HistoryPanel v-else-if="tab === 'history'" :task="task" />
        <ConfigPanel v-else :task="task" @edit="emit('edit', task.id)" />
      </div>
    </template>

    <div v-else-if="!tasks.tasks.length" class="m-auto flex max-w-sm flex-col items-center gap-3 text-center">
      <span class="material-symbols-outlined text-5xl text-slate-700">rocket_launch</span>
      <p class="text-sm font-bold text-slate-300">{{ t('tasks.detail.firstTitle') }}</p>
      <p class="text-xs leading-relaxed text-slate-500">
        {{ t('tasks.detail.firstDesc') }}
      </p>
      <button
        class="mt-1 flex items-center gap-1.5 rounded-lg bg-primary px-4 py-2 text-xs font-bold text-white shadow-lg shadow-primary/20 hover:bg-blue-700"
        @click="emit('create')"
      >
        <span class="material-symbols-outlined text-base">add</span>{{ t('tasks.detail.newTask') }}
      </button>
    </div>

    <div v-else class="m-auto flex flex-col items-center gap-3 text-center">
      <span class="material-symbols-outlined text-5xl text-slate-700">checklist</span>
      <p class="text-sm font-bold text-slate-300">{{ t('tasks.detail.pickTask') }}</p>
    </div>
  </main>
</template>
