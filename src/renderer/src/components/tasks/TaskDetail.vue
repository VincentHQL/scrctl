<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { scheduleText } from '@shared/schedule'
import { whenText } from '@/services/taskFormat'
import { useTasksStore } from '@/stores/tasks'
import { useUiStore } from '@/stores/ui'
import ConfigPanel from './ConfigPanel.vue'
import HistoryPanel from './HistoryPanel.vue'
import RunsPanel from './RunsPanel.vue'

const props = defineProps<{ taskId: string | null }>()
const emit = defineEmits<{ edit: [id: string]; create: []; duplicated: [id: string] }>()

const tasks = useTasksStore()
const ui = useUiStore()

type Tab = 'runs' | 'history' | 'config'
const tabs: { key: Tab; label: string; icon: string }[] = [
  { key: 'runs', label: '设备运行', icon: 'devices' },
  { key: 'history', label: '运行历史', icon: 'history' },
  { key: 'config', label: '任务配置', icon: 'tune' }
]
const tab = ref<Tab>('runs')
watch(() => props.taskId, () => (tab.value = 'runs'))

const task = computed(() => (props.taskId ? (tasks.tasksById.get(props.taskId) ?? null) : null))
const active = computed(() => (task.value ? tasks.activeCount(task.value.id) : 0))

const targetText = computed(() => {
  const t = task.value
  if (!t) return ''
  if (t.target.kind === 'devices') return `指定设备 · ${t.target.serials.length} 台`
  const group = tasks.groups[t.target.groupId]
  return group ? `${group.name} · ${group.serials.length} 台` : '分组已不存在'
})

async function duplicate(): Promise<void> {
  if (!task.value) return
  const copy = await tasks.duplicate(task.value.id)
  if (copy) emit('duplicated', copy.id)
}

async function stop(): Promise<void> {
  if (!task.value) return
  if (await ui.confirm('停止任务', `将停止「${task.value.name}」在 ${active.value} 台设备上的运行。`)) await tasks.stop(task.value.id)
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
              >{{ active }} 台运行中</span
            >
            <span v-else class="shrink-0 rounded-full border border-white/10 px-2 py-0.5 text-[10px] font-bold text-slate-500">空闲</span>
          </div>
          <div class="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-slate-500">
            <span class="flex items-center gap-1"
              ><span class="material-symbols-outlined text-sm">code</span
              ><span class="font-code">{{ task.project }}/{{ task.entry }}</span></span
            >
            <span class="flex items-center gap-1"><span class="material-symbols-outlined text-sm">devices</span>{{ targetText }}</span>
            <span class="flex items-center gap-1"
              ><span class="material-symbols-outlined text-sm">schedule</span>{{ scheduleText(task.schedule)
              }}<template v-if="task.nextRunAt"> · 下次 {{ whenText(new Date(task.nextRunAt)) }}</template></span
            >
            <span class="flex items-center gap-1"
              ><span class="material-symbols-outlined text-sm">timer</span
              >{{ task.timeoutSeconds ? `超时 ${task.timeoutSeconds >= 60 ? `${Math.round(task.timeoutSeconds / 60)} 分钟` : `${task.timeoutSeconds} 秒`}` : '不限时' }}</span
            >
          </div>
        </div>
        <div class="flex shrink-0 items-center gap-2">
          <button
            class="flex items-center gap-1 rounded-lg border border-white/10 px-3 py-1.5 text-xs font-bold text-slate-300 transition-colors hover:bg-white/5"
            @click="emit('edit', task.id)"
          >
            <span class="material-symbols-outlined text-base">edit</span>编辑
          </button>
          <button
            class="rounded-lg border border-white/10 p-1.5 text-slate-400 transition-colors hover:bg-white/5 hover:text-white"
            title="复制任务"
            @click="duplicate"
          >
            <span class="material-symbols-outlined text-base">content_copy</span>
          </button>
          <button
            v-if="active"
            class="flex items-center gap-1 rounded-lg border border-red-500/20 bg-red-500/10 px-3.5 py-1.5 text-xs font-bold text-red-400 hover:bg-red-500/20"
            @click="stop"
          >
            <span class="material-symbols-outlined text-base">stop</span>停止全部
          </button>
          <button
            v-else
            class="flex items-center gap-1 rounded-lg bg-accent-success px-3.5 py-1.5 text-xs font-bold text-white shadow-lg shadow-emerald-500/20 hover:bg-emerald-600"
            @click="tasks.run(task.id)"
          >
            <span class="material-symbols-outlined text-base">play_arrow</span>立即运行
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
          v-for="t in tabs"
          :key="t.key"
          class="-mb-px flex items-center gap-1.5 border-b-2 px-3 py-2.5 text-xs font-bold transition-colors"
          :class="tab === t.key ? 'border-primary text-blue-400' : 'border-transparent text-slate-500 hover:text-slate-300'"
          @click="tab = t.key"
        >
          <span class="material-symbols-outlined text-base">{{ t.icon }}</span>{{ t.label }}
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
      <p class="text-sm font-bold text-slate-300">创建第一个任务</p>
      <p class="text-xs leading-relaxed text-slate-500">
        任务把脚本库里的脚本、目标设备和调度方式组合在一起,可以手动运行,也可以定时在一批设备上自动运行。
      </p>
      <button
        class="mt-1 flex items-center gap-1.5 rounded-lg bg-primary px-4 py-2 text-xs font-bold text-white shadow-lg shadow-primary/20 hover:bg-blue-700"
        @click="emit('create')"
      >
        <span class="material-symbols-outlined text-base">add</span>新建任务
      </button>
    </div>

    <div v-else class="m-auto flex flex-col items-center gap-3 text-center">
      <span class="material-symbols-outlined text-5xl text-slate-700">checklist</span>
      <p class="text-sm font-bold text-slate-300">选择左侧的任务查看详情</p>
    </div>
  </main>
</template>
