<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { scheduleText } from '@shared/schedule'
import { isTaskRunActive, type TaskView } from '@shared/types'
import { whenText } from '@/services/taskFormat'
import { useTasksStore } from '@/stores/tasks'

const selectedId = defineModel<string | null>('selectedId', { required: true })
defineEmits<{ edit: [id: string] }>()

const { t } = useI18n()
const tasks = useTasksStore()

type Filter = 'all' | 'running' | 'scheduled' | 'manual'
const filters = computed<{ key: Filter; label: string }[]>(() => [
  { key: 'all', label: t('tasks.list.all') },
  { key: 'running', label: t('tasks.runState.running') },
  { key: 'scheduled', label: t('tasks.trigger.schedule') },
  { key: 'manual', label: t('tasks.trigger.manual') }
])
const filter = ref<Filter>('all')
const query = ref('')

const visible = computed(() => {
  const q = query.value.trim().toLowerCase()
  return tasks.tasks.filter((task) => {
    if (q && !`${task.name} ${task.project} ${task.entry}`.toLowerCase().includes(q)) return false
    if (filter.value === 'running') return tasks.activeCount(task.id) > 0
    if (filter.value === 'scheduled') return task.schedule.kind !== 'manual'
    if (filter.value === 'manual') return task.schedule.kind === 'manual'
    return true
  })
})

function targetText(task: TaskView): string {
  if (task.target.kind === 'devices') {
    return t('tasks.detail.targetDevices', { n: task.target.serials.length }, task.target.serials.length)
  }
  const group = tasks.groups[task.target.groupId]
  return group ? t('tasks.detail.targetGroup', { name: group.name, n: group.serials.length }, group.serials.length) : t('tasks.config.groupGone')
}

function progress(task: TaskView): { active: number; done: number; total: number; failed: number } {
  const runs = tasks.runsOf(task.id)
  return {
    active: runs.filter((r) => isTaskRunActive(r.state)).length,
    done: runs.filter((r) => !isTaskRunActive(r.state)).length,
    total: runs.length,
    failed: runs.filter((r) => r.state === 'failed').length
  }
}

function barClass(task: TaskView): string {
  const p = progress(task)
  if (p.active) return 'bg-blue-500 bar-run'
  return p.failed ? 'bg-amber-400' : 'bg-emerald-500'
}

function toggle(task: TaskView): void {
  void tasks.setScheduleEnabled(task.id, !task.schedule.enabled)
}
</script>

<template>
  <aside class="flex min-w-0 flex-1 flex-col border-r border-white/5 bg-[#080B14]">
    <div class="space-y-2.5 p-3">
      <div class="relative">
        <span class="material-symbols-outlined absolute top-1/2 left-2.5 -translate-y-1/2 text-base text-slate-500">search</span>
        <input
          v-model="query"
          class="w-full rounded-lg border border-white/10 bg-white/5 py-1.5 pr-3 pl-8 text-xs text-white placeholder-slate-500 outline-none transition-all focus:bg-white/10 focus:ring-1 focus:ring-primary"
          :placeholder="t('tasks.list.search')"
          type="text"
        />
      </div>
      <div class="flex items-center gap-1 rounded-lg bg-white/5 p-1 text-[11px] font-bold">
        <button
          v-for="f in filters"
          :key="f.key"
          class="flex-1 rounded-md px-2 py-1 transition-colors"
          :class="filter === f.key ? 'bg-primary text-white shadow' : 'text-slate-400 hover:bg-white/10 hover:text-white'"
          @click="filter = f.key"
        >
          {{ f.label }}
        </button>
      </div>
    </div>

    <div class="custom-scrollbar flex-1 space-y-1.5 overflow-y-auto px-3 pb-3">
      <div
        v-for="task in visible"
        :key="task.id"
        class="group cursor-pointer rounded-xl border p-3 transition-colors"
        :class="selectedId === task.id ? 'border-primary/30 bg-primary/10' : 'border-white/5 bg-white/[0.03] hover:bg-white/5'"
        @click="selectedId = task.id"
      >
        <div class="flex items-start justify-between gap-2">
          <div class="min-w-0">
            <div class="flex items-center gap-1.5">
              <span v-if="progress(task).active" class="h-1.5 w-1.5 shrink-0 animate-pulse rounded-full bg-blue-400"></span>
              <h3 class="truncate text-sm font-bold" :class="selectedId === task.id ? 'text-blue-300' : 'text-slate-100'">{{ task.name }}</h3>
            </div>
            <p class="mt-0.5 truncate font-code text-[10px] text-slate-500">{{ task.project }}/{{ task.entry }}</p>
          </div>
          <div class="hidden shrink-0 items-center gap-0.5 group-hover:flex">
            <button
              v-if="progress(task).active"
              class="rounded p-1 text-red-400 hover:bg-red-500/10"
              :title="t('tasks.runs.stop')"
              @click.stop="tasks.stop(task.id)"
            >
              <span class="material-symbols-outlined text-base">stop</span>
            </button>
            <button v-else class="rounded p-1 text-emerald-400 hover:bg-emerald-500/10" :title="t('tasks.detail.runNow')" @click.stop="tasks.run(task.id)">
              <span class="material-symbols-outlined text-base">play_arrow</span>
            </button>
            <button class="rounded p-1 text-slate-400 hover:bg-white/10 hover:text-white" :title="t('tasks.list.edit')" @click.stop="$emit('edit', task.id)">
              <span class="material-symbols-outlined text-base">edit</span>
            </button>
          </div>
        </div>

        <div class="mt-2.5 flex items-center justify-between gap-2 text-[11px]">
          <span
            class="flex items-center gap-1 rounded-md border px-1.5 py-0.5 font-bold"
            :class="
              task.schedule.kind === 'manual'
                ? 'border-white/10 text-slate-400'
                : task.schedule.enabled
                  ? 'border-blue-500/20 bg-blue-500/10 text-blue-300'
                  : 'border-white/10 text-slate-500 line-through'
            "
          >
            <span class="material-symbols-outlined text-xs">{{
              { manual: 'touch_app', once: 'event', interval: 'update', daily: 'today' }[task.schedule.kind]
            }}</span
            >{{ scheduleText(task.schedule) }}
          </span>
          <button
            v-if="task.schedule.kind !== 'manual'"
            class="relative h-4 w-7 shrink-0 rounded-full transition-colors"
            :class="task.schedule.enabled ? 'bg-primary' : 'bg-white/15'"
            :title="task.schedule.enabled ? t('tasks.list.scheduleOnTitle') : t('tasks.list.scheduleOffTitle')"
            @click.stop="toggle(task)"
          >
            <span
              class="absolute top-0.5 h-3 w-3 rounded-full transition-all"
              :class="task.schedule.enabled ? 'left-3.5 bg-white' : 'left-0.5 bg-slate-300'"
            ></span>
          </button>
        </div>

        <div class="mt-2 flex items-center gap-1 text-[10px] text-slate-500">
          <span class="material-symbols-outlined text-xs">devices</span><span class="truncate">{{ targetText(task) }}</span>
        </div>
        <div v-if="task.nextTaskId && tasks.tasksById.get(task.nextTaskId)" class="mt-1 flex items-center gap-1 text-[10px] text-slate-500">
          <span class="material-symbols-outlined text-xs">subdirectory_arrow_right</span>
          <span class="truncate">{{ t('tasks.list.chainTo', { name: tasks.tasksById.get(task.nextTaskId)!.name }) }}</span>
        </div>

        <div v-if="progress(task).total" class="mt-2.5">
          <div class="mb-1 flex justify-between text-[10px] text-slate-500">
            <span>{{ progress(task).active ? t('tasks.detail.runningCount', { n: progress(task).active }, progress(task).active) : t('tasks.list.lastRun') }}</span>
            <span class="font-code">{{ progress(task).done }}/{{ progress(task).total }}</span>
          </div>
          <div class="h-1 overflow-hidden rounded-full bg-white/10">
            <div
              class="h-full rounded-full transition-all"
              :class="barClass(task)"
              :style="{ width: `${Math.round((progress(task).done / progress(task).total) * 100)}%` }"
            ></div>
          </div>
        </div>

        <div class="mt-2 text-[10px] text-slate-600">
          <template v-if="task.nextRunAt">{{ t('tasks.detail.next') }} {{ whenText(new Date(task.nextRunAt)) }}</template>
          <template v-else-if="task.schedule.kind !== 'manual'">{{ task.schedule.enabled ? t('tasks.list.finished') : t('tasks.list.scheduleOff') }}</template>
        </div>
      </div>

      <p v-if="!visible.length && tasks.tasks.length" class="px-2 py-8 text-center text-xs text-slate-600">{{ t('tasks.list.noMatch') }}</p>
      <p v-else-if="!tasks.tasks.length" class="px-2 py-8 text-center text-xs text-slate-600">{{ t('tasks.list.none') }}</p>
    </div>

    <div class="border-t border-white/5 p-3 text-[10px] leading-relaxed text-slate-500">
      <span class="material-symbols-outlined mr-0.5 align-middle text-xs">info</span>
      {{ t('tasks.list.concurrency', { n: tasks.snapshot.maxConcurrent }, tasks.snapshot.maxConcurrent) }}
    </div>
  </aside>
</template>
