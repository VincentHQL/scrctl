<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { whenText } from '@/services/taskFormat'
import { useTasksStore } from '@/stores/tasks'
import { useUiStore } from '@/stores/ui'

defineEmits<{ new: [] }>()

const { t } = useI18n()
const tasks = useTasksStore()
const ui = useUiStore()

const chips = computed(() => [
  { icon: 'play_circle', label: t('tasks.runState.running'), value: tasks.stats.running, cls: 'border-blue-500/20 bg-blue-500/10 text-blue-400' },
  { icon: 'schedule', label: t('tasks.runs.queued'), value: tasks.stats.pending, cls: 'border-amber-500/20 bg-amber-500/10 text-amber-400' },
  { icon: 'check_circle', label: t('tasks.header.succeededToday'), value: tasks.stats.succeededToday, cls: 'border-emerald-500/20 bg-emerald-500/10 text-emerald-400' },
  { icon: 'error', label: t('tasks.header.failedToday'), value: tasks.stats.failedToday, cls: 'border-red-500/20 bg-red-500/10 text-red-400' }
])

const active = computed(() => tasks.stats.running + tasks.stats.pending)

async function stopAll(): Promise<void> {
  if (!(await ui.confirm(t('tasks.header.stopAllTitle'), t('tasks.header.stopAllMessage', { n: active.value }, active.value)))) return
  await tasks.stopAll()
}
</script>

<template>
  <header class="flex h-14 shrink-0 items-center justify-between gap-4 border-b border-white/5 bg-[#080B14] px-5 whitespace-nowrap">
    <div class="flex shrink-0 items-center gap-3">
      <div class="rounded-lg bg-linear-to-br from-primary to-blue-600 p-1.5 shadow-lg shadow-primary/20">
        <span class="material-symbols-outlined text-xl text-white">task_alt</span>
      </div>
      <div class="flex flex-col">
        <h1 class="text-sm leading-none font-bold tracking-tight text-white">{{ t('toolbar.taskCenter') }}</h1>
        <p class="mt-1 text-[9px] font-bold text-primary uppercase">TASK SCHEDULER</p>
      </div>
    </div>

    <div class="flex min-w-0 items-center gap-2 overflow-hidden">
      <div
        v-for="chip in chips"
        :key="chip.label"
        class="flex shrink-0 items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11px] font-bold"
        :class="chip.cls"
      >
        <span class="material-symbols-outlined text-sm">{{ chip.icon }}</span>{{ chip.label }}
        <span class="font-code text-xs">{{ chip.value }}</span>
      </div>
      <template v-if="tasks.nextScheduled">
        <div class="mx-1 hidden h-6 w-px bg-white/10 xl:block"></div>
        <div class="hidden items-center gap-1.5 truncate text-[11px] text-slate-400 xl:flex">
          <span class="material-symbols-outlined text-sm">alarm</span>{{ t('tasks.header.nextScheduled') }}
          <b class="truncate font-code text-slate-200"
            >{{ whenText(tasks.nextScheduled.at) }} · {{ tasks.nextScheduled.task.name }}</b
          >
        </div>
      </template>
    </div>

    <div class="flex shrink-0 items-center gap-2">
      <button
        class="flex items-center gap-1.5 rounded-lg border border-red-500/20 bg-red-500/10 px-3 py-1.5 text-xs font-bold text-red-400 transition-colors hover:bg-red-500/20 disabled:pointer-events-none disabled:opacity-40"
        :disabled="!active"
        @click="stopAll"
      >
        <span class="material-symbols-outlined text-base">stop_circle</span>{{ t('tasks.header.stopAll') }}
      </button>
      <button
        class="flex items-center gap-1.5 rounded-lg bg-primary px-3.5 py-1.5 text-xs font-bold text-white shadow-lg shadow-primary/20 transition-colors hover:bg-blue-700"
        @click="$emit('new')"
      >
        <span class="material-symbols-outlined text-base">add</span>{{ t('tasks.detail.newTask') }}
      </button>
    </div>
  </header>
</template>
