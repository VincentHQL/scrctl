<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { scheduleText } from '@shared/schedule'
import type { TaskView } from '@shared/types'
import { whenText } from '@/services/taskFormat'
import { useDevicesStore } from '@/stores/devices'
import { useTasksStore } from '@/stores/tasks'

const props = defineProps<{ task: TaskView }>()
defineEmits<{ edit: [] }>()

const { t } = useI18n()
const tasks = useTasksStore()
const devices = useDevicesStore()

const targetSerials = computed(() => {
  const target = props.task.target
  return target.kind === 'devices' ? target.serials : (tasks.groups[target.groupId]?.serials ?? [])
})
const onlineCount = computed(() => targetSerials.value.filter((s) => devices.bySerial.get(s)?.state === 'online').length)
const targetName = computed(() => {
  const target = props.task.target
  if (target.kind === 'devices') return t('tasks.config.targetDevices')
  return tasks.groups[target.groupId]?.name ?? t('tasks.config.groupGone')
})
const nextRun = computed(() => (props.task.nextRunAt ? whenText(new Date(props.task.nextRunAt)) : '-'))
const deviceArgsCount = computed(() => Object.keys(props.task.deviceArgs).length)
const deviceArgsText = computed(() => JSON.stringify(props.task.deviceArgs, null, 2))
const nextTaskName = computed(() => {
  if (!props.task.nextTaskId) return t('tasks.config.nextTaskNone')
  return tasks.tasksById.get(props.task.nextTaskId)?.name ?? t('tasks.config.nextTaskNone')
})
const chainedFromText = computed(() => {
  const names = tasks.tasks.filter((task) => task.nextTaskId === props.task.id).map((task) => task.name)
  return names.length ? t('tasks.config.chainedFromList', { names: names.join('、') }) : t('tasks.config.chainedFromNone')
})

const timeoutText = computed(() => {
  const seconds = props.task.timeoutSeconds
  if (!seconds) return t('tasks.config.timeoutNone')
  return seconds >= 60
    ? t('tasks.config.timeoutMinutes', { n: Math.round(seconds / 60) }, Math.round(seconds / 60))
    : t('tasks.config.timeoutSeconds', { n: seconds }, seconds)
})

const rows = computed(() => [
  { title: t('tasks.config.sectionScript'), items: [
    [t('tasks.editor.project'), props.task.project],
    [t('tasks.editor.entry'), props.task.entry],
    [t('tasks.editor.timeout'), timeoutText.value],
    [t('tasks.config.retries'), props.task.retries ? t('tasks.config.retriesMax', { n: props.task.retries }, props.task.retries) : t('tasks.editor.noRetry')],
    [t('tasks.config.nextTask'), nextTaskName.value],
    [t('tasks.config.chainedFrom'), chainedFromText.value]
  ] },
  { title: t('tasks.config.sectionTarget'), items: [
    [t('tasks.config.target'), t('tasks.config.targetSummary', { name: targetName.value, n: targetSerials.value.length, online: onlineCount.value }, targetSerials.value.length)],
    [t('tasks.config.schedule'), scheduleText(props.task.schedule)],
    [t('tasks.config.scheduleState'), props.task.schedule.kind === 'manual' ? '-' : props.task.schedule.enabled ? t('tasks.config.on') : t('tasks.config.off')],
    [t('tasks.config.nextRun'), nextRun.value]
  ] }
])
</script>

<template>
  <div class="custom-scrollbar flex-1 overflow-auto p-5">
    <div class="grid max-w-4xl grid-cols-2 gap-5">
      <div v-for="section in rows" :key="section.title" class="rounded-xl border border-white/5 bg-white/[0.03] p-4">
        <h4 class="mb-1 text-[11px] font-bold tracking-wider text-slate-500 uppercase">{{ section.title }}</h4>
        <div v-for="[label, value] in section.items" :key="label" class="flex items-start justify-between gap-6 border-b border-white/5 py-2.5 text-xs last:border-0">
          <span class="shrink-0 text-slate-500">{{ label }}</span>
          <span class="text-right text-slate-200">{{ value }}</span>
        </div>
      </div>

      <div class="rounded-xl border border-white/5 bg-white/[0.03] p-4">
        <h4 class="mb-2 text-[11px] font-bold tracking-wider text-slate-500 uppercase">{{ t('tasks.config.args') }}</h4>
        <pre class="max-h-48 overflow-auto rounded-lg bg-[#080B14] p-3 font-code text-[11px] leading-5 text-slate-300 select-text">{{ task.args }}</pre>
      </div>

      <div class="rounded-xl border border-white/5 bg-white/[0.03] p-4">
        <h4 class="mb-2 text-[11px] font-bold tracking-wider text-slate-500 uppercase">{{ t('tasks.config.deviceArgs') }}</h4>
        <pre
          v-if="deviceArgsCount"
          class="max-h-48 overflow-auto rounded-lg bg-[#080B14] p-3 font-code text-[11px] leading-5 text-slate-300 select-text"
          >{{ deviceArgsText }}</pre
        >
        <p v-else class="text-xs text-slate-500">{{ t('tasks.config.noDeviceArgs') }}</p>
      </div>

      <div class="space-y-3">
        <div class="flex items-start gap-2 rounded-xl border border-white/5 bg-white/[0.03] p-4 text-[11px] leading-relaxed text-slate-400">
          <span class="material-symbols-outlined text-base text-blue-400">rule</span>
          <ul class="list-disc space-y-1 pl-3.5">
            <li>{{ t('tasks.config.rule1') }}</li>
            <li>{{ t('tasks.config.rule2') }}</li>
            <li>{{ t('tasks.config.rule3') }}</li>
          </ul>
        </div>
        <div class="flex items-start gap-2 rounded-xl border border-amber-500/20 bg-amber-500/5 p-4 text-[11px] leading-relaxed text-amber-200/80">
          <span class="material-symbols-outlined text-base text-amber-400">warning</span>
          <span>
            {{ t('tasks.config.warning1') }}
            <span class="font-code">uiautomator dump</span> {{ t('tasks.config.warning2') }}
          </span>
        </div>
        <button
          class="flex items-center gap-1 rounded-lg border border-white/10 px-3 py-1.5 text-xs font-bold text-slate-300 transition-colors hover:bg-white/5"
          @click="$emit('edit')"
        >
          <span class="material-symbols-outlined text-base">edit</span>{{ t('tasks.config.edit') }}
        </button>
      </div>
    </div>
  </div>
</template>
