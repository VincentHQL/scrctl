<script setup lang="ts">
import { onMounted, ref, watch } from 'vue'
import SplitHandle from '@/components/studio/SplitHandle.vue'
import PromptDialog from '@/components/PromptDialog.vue'
import TaskDetail from '@/components/tasks/TaskDetail.vue'
import TaskEditor from '@/components/tasks/TaskEditor.vue'
import TaskList from '@/components/tasks/TaskList.vue'
import TasksHeader from '@/components/tasks/TasksHeader.vue'
import { useDevicesStore } from '@/stores/devices'
import { useTasksStore } from '@/stores/tasks'
import { useUiStore } from '@/stores/ui'

const tasks = useTasksStore()
const devices = useDevicesStore()
const ui = useUiStore()

const selectedId = ref<string | null>(null)

/** the task list stays at least this wide, and the detail keeps at least this much room */
const LIST_MIN = 220
const DETAIL_MIN = 420

const body = ref<HTMLElement | null>(null)

function resizeList(delta: number): void {
  const room = body.value?.clientWidth ?? 0
  const max = tasks.layout.list + room - DETAIL_MIN
  tasks.layout.list = Math.max(LIST_MIN, Math.min(tasks.layout.list + delta, Math.max(LIST_MIN, max)))
}
/** undefined: editor closed, null: a new task, otherwise the task being edited */
const editing = ref<string | null | undefined>(undefined)

// keep a task selected: the first one at start, a neighbour after the selected one is deleted
watch(
  () => tasks.tasks.map((t) => t.id),
  (ids, before) => {
    if (selectedId.value && ids.includes(selectedId.value)) return
    const index = before && selectedId.value ? before.indexOf(selectedId.value) : 0
    selectedId.value = ids[Math.min(Math.max(index, 0), ids.length - 1)] ?? null
  },
  { immediate: true }
)

onMounted(async () => {
  await Promise.all([devices.init(), tasks.init()])
})
</script>

<template>
  <div class="studio flex h-full flex-col bg-background-dark text-slate-200">
    <TasksHeader @new="editing = null" />
    <div ref="body" class="flex min-h-0 flex-1">
      <div class="flex min-h-0 shrink-0" :style="{ width: tasks.layout.list + 'px' }">
        <TaskList v-model:selected-id="selectedId" @edit="editing = $event" />
        <SplitHandle direction="x" @drag="resizeList" @reset="tasks.resetLayout('list')" />
      </div>
      <TaskDetail
        :task-id="selectedId"
        @edit="editing = $event"
        @create="editing = null"
        @duplicated="selectedId = $event"
      />
    </div>

    <TaskEditor v-if="editing !== undefined" :key="editing ?? 'new'" :task-id="editing" @close="editing = undefined" @saved="selectedId = $event" />
    <PromptDialog />

    <div
      v-if="ui.message"
      class="pointer-events-none fixed bottom-4 left-1/2 z-[60] max-w-[70%] -translate-x-1/2 rounded-lg border px-4 py-2 text-xs font-bold shadow-xl"
      :class="
        ui.message.kind === 'error'
          ? 'border-red-500/30 bg-red-500/15 text-red-300'
          : ui.message.kind === 'success'
            ? 'border-emerald-500/30 bg-emerald-500/15 text-emerald-300'
            : 'border-white/10 bg-white/10 text-slate-200'
      "
    >
      {{ ui.message.text }}
    </div>
  </div>
</template>
