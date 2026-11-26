<script setup lang="ts">
import { computed } from 'vue'
import type { TaskHistoryEntry, TaskView } from '@shared/types'
import { durationText, TRIGGER_ICON, TRIGGER_TEXT, whenText } from '@/services/taskFormat'
import { useTasksStore } from '@/stores/tasks'

const props = defineProps<{ task: TaskView }>()

const tasks = useTasksStore()

const entries = computed(() => tasks.history.filter((h) => h.taskId === props.task.id))

function verdict(entry: TaskHistoryEntry): { text: string; cls: string } {
  if (entry.total === 0) return { text: '已跳过', cls: 'border-slate-500/20 bg-slate-500/10 text-slate-400' }
  if (entry.failed === 0 && entry.stopped === 0) return { text: '全部成功', cls: 'border-emerald-500/20 bg-emerald-500/10 text-emerald-400' }
  if (entry.succeeded === 0 && entry.failed > 0) return { text: '全部失败', cls: 'border-red-500/20 bg-red-500/10 text-red-400' }
  return { text: '部分未成功', cls: 'border-amber-500/20 bg-amber-500/10 text-amber-400' }
}
</script>

<template>
  <div v-if="!entries.length" class="m-auto flex flex-col items-center gap-3 text-center">
    <span class="material-symbols-outlined text-5xl text-slate-700">history</span>
    <p class="text-sm font-bold text-slate-300">还没有运行历史</p>
    <p class="max-w-xs text-xs leading-relaxed text-slate-500">每次启动结束后会在这里留下一条记录,即使清理了设备运行记录也会保留。</p>
  </div>
  <div v-else class="custom-scrollbar flex-1 overflow-auto">
    <table class="w-full text-left text-xs whitespace-nowrap">
      <thead class="sticky top-0 bg-background-dark text-[10px] font-bold tracking-wider text-slate-500 uppercase">
        <tr>
          <th class="py-2.5 pl-5">开始时间</th>
          <th>触发</th>
          <th>设备数</th>
          <th>成功</th>
          <th>失败</th>
          <th>停止</th>
          <th>总耗时</th>
          <th class="pr-5">结果</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="entry in entries" :key="entry.id" class="border-t border-white/5 hover:bg-white/[0.04]">
          <td class="py-3 pl-5 font-code text-slate-200">{{ whenText(new Date(entry.startedAt)) }}</td>
          <td>
            <span class="flex w-fit items-center gap-1 text-slate-400">
              <span class="material-symbols-outlined text-sm">{{ TRIGGER_ICON[entry.trigger] }}</span>{{ TRIGGER_TEXT[entry.trigger] }}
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
