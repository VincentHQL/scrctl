<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import type { TaskHistoryEntry, TaskView } from '@shared/types'
import { durationText, TRIGGER_ICON, triggerText, whenText } from '@/services/taskFormat'
import { useTasksStore } from '@/stores/tasks'

const props = defineProps<{ task: TaskView }>()

const { t } = useI18n()
const tasks = useTasksStore()

const entries = computed(() => tasks.history.filter((h) => h.taskId === props.task.id))

function verdict(entry: TaskHistoryEntry): { text: string; cls: string } {
  if (entry.total === 0) return { text: t('tasks.history.skipped'), cls: 'border-slate-500/20 bg-slate-500/10 text-slate-400' }
  if (entry.failed === 0 && entry.stopped === 0) return { text: t('tasks.history.allSucceeded'), cls: 'border-emerald-500/20 bg-emerald-500/10 text-emerald-400' }
  if (entry.succeeded === 0 && entry.failed > 0) return { text: t('tasks.history.allFailed'), cls: 'border-red-500/20 bg-red-500/10 text-red-400' }
  return { text: t('tasks.history.partial'), cls: 'border-amber-500/20 bg-amber-500/10 text-amber-400' }
}
</script>

<template>
  <div v-if="!entries.length" class="m-auto flex flex-col items-center gap-3 text-center">
    <span class="material-symbols-outlined text-5xl text-slate-700">history</span>
    <p class="text-sm font-bold text-slate-300">{{ t('tasks.history.empty') }}</p>
    <p class="max-w-xs text-xs leading-relaxed text-slate-500">{{ t('tasks.history.emptyHint') }}</p>
  </div>
  <div v-else class="custom-scrollbar flex-1 overflow-auto">
    <table class="w-full text-left text-xs whitespace-nowrap">
      <thead class="sticky top-0 bg-background-dark text-[10px] font-bold tracking-wider text-slate-500 uppercase">
        <tr>
          <th class="py-2.5 pl-5">{{ t('tasks.history.startedAt') }}</th>
          <th>{{ t('tasks.history.trigger') }}</th>
          <th>{{ t('tasks.history.devices') }}</th>
          <th>{{ t('tasks.runState.succeeded') }}</th>
          <th>{{ t('tasks.runState.failed') }}</th>
          <th>{{ t('tasks.history.stopped') }}</th>
          <th>{{ t('tasks.history.duration') }}</th>
          <th class="pr-5">{{ t('tasks.history.result') }}</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="entry in entries" :key="entry.id" class="border-t border-white/5 hover:bg-white/[0.04]">
          <td class="py-3 pl-5 font-code text-slate-200">{{ whenText(new Date(entry.startedAt)) }}</td>
          <td>
            <span class="flex w-fit items-center gap-1 text-slate-400">
              <span class="material-symbols-outlined text-sm">{{ TRIGGER_ICON[entry.trigger] }}</span>{{ triggerText(entry.trigger) }}
            </span>
          </td>
          <td class="font-code text-slate-300">{{ entry.total }}</td>
          <td class="font-code" :class="entry.succeeded ? 'text-emerald-400' : 'text-slate-600'">{{ entry.succeeded }}</td>
          <td class="font-code" :class="entry.failed ? 'text-red-400' : 'text-slate-600'">{{ entry.failed }}</td>
          <td class="font-code" :class="entry.stopped ? 'text-slate-300' : 'text-slate-600'">{{ entry.stopped }}</td>
          <td class="font-code text-slate-400">{{ durationText(entry.startedAt, entry.finishedAt) }}</td>
          <td class="pr-5">
            <span class="rounded-md border px-1.5 py-0.5 text-[10px] font-bold" :class="verdict(entry).cls">{{ verdict(entry).text }}</span>
            <span v-if="entry.note" class="ml-2 text-slate-500">{{ entry.note }}</span>
          </td>
        </tr>
      </tbody>
    </table>
  </div>
</template>
