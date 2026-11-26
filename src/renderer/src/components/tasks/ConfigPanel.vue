<script setup lang="ts">
import { computed } from 'vue'
import { scheduleText } from '@shared/schedule'
import type { TaskView } from '@shared/types'
import { whenText } from '@/services/taskFormat'
import { useDevicesStore } from '@/stores/devices'
import { useTasksStore } from '@/stores/tasks'

const props = defineProps<{ task: TaskView }>()
defineEmits<{ edit: [] }>()

const tasks = useTasksStore()
const devices = useDevicesStore()

const targetSerials = computed(() => {
  const t = props.task
  return t.target.kind === 'devices' ? t.target.serials : (tasks.groups[t.target.groupId]?.serials ?? [])
})
const onlineCount = computed(() => targetSerials.value.filter((s) => devices.bySerial.get(s)?.state === 'online').length)
const targetName = computed(() => {
  const t = props.task
  if (t.target.kind === 'devices') return '指定设备'
  return tasks.groups[t.target.groupId]?.name ?? '分组已不存在'
})
const nextRun = computed(() => (props.task.nextRunAt ? whenText(new Date(props.task.nextRunAt)) : '-'))

const rows = computed(() => [
  { title: '脚本', items: [
    ['脚本工程', props.task.project],
    ['入口文件', props.task.entry],
    ['单设备超时', props.task.timeoutSeconds ? `${props.task.timeoutSeconds >= 60 ? Math.round(props.task.timeoutSeconds / 60) : props.task.timeoutSeconds} ${props.task.timeoutSeconds >= 60 ? '分钟' : '秒'}` : '不限制'],
    ['失败后重试', props.task.retries ? `最多 ${props.task.retries} 次` : '不重试']
  ] },
  { title: '设备与调度', items: [
    ['目标设备', `${targetName.value} · ${targetSerials.value.length} 台(${onlineCount.value} 台在线)`],
    ['调度方式', scheduleText(props.task.schedule)],
    ['定时状态', props.task.schedule.kind === 'manual' ? '-' : props.task.schedule.enabled ? '已开启' : '已关闭'],
    ['下次运行', nextRun.value]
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
        <h4 class="mb-2 text-[11px] font-bold tracking-wider text-slate-500 uppercase">运行参数</h4>
        <pre class="max-h-48 overflow-auto rounded-lg bg-[#080B14] p-3 font-code text-[11px] leading-5 text-slate-300 select-text">{{ task.args }}</pre>
      </div>

      <div class="space-y-3">
        <div class="flex items-start gap-2 rounded-xl border border-white/5 bg-white/[0.03] p-4 text-[11px] leading-relaxed text-slate-400">
          <span class="material-symbols-outlined text-base text-blue-400">rule</span>
          <ul class="list-disc space-y-1 pl-3.5">
            <li>设备上该任务还在运行时,不会重复启动。</li>
            <li>定时触发时只在线的设备会运行,掉线的设备本次跳过。</li>
            <li>运行中设备掉线,该设备的这次运行会直接标记为失败。</li>
          </ul>
        </div>
        <div class="flex items-start gap-2 rounded-xl border border-amber-500/20 bg-amber-500/5 p-4 text-[11px] leading-relaxed text-amber-200/80">
          <span class="material-symbols-outlined text-base text-amber-400">warning</span>
          <span>
            脚本使用选择器(text()、id() 等)时会占用设备的 UI 自动化连接,运行期间
            <span class="font-code">uiautomator dump</span> 和 AI 助手的界面树工具可能失败。
          </span>
        </div>
        <button
          class="flex items-center gap-1 rounded-lg border border-white/10 px-3 py-1.5 text-xs font-bold text-slate-300 transition-colors hover:bg-white/5"
          @click="$emit('edit')"
        >
          <span class="material-symbols-outlined text-base">edit</span>编辑任务
        </button>
      </div>
    </div>
  </div>
</template>
