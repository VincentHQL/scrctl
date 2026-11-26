<script setup lang="ts">
import { computed, ref } from 'vue'
import { useFiltersStore } from '@/stores/filters'
import { useGroupsStore, type GroupNode } from '@/stores/groups'
import { useSelectionStore } from '@/stores/selection'
import { useUiStore } from '@/stores/ui'

const props = defineProps<{ node: GroupNode; depth: number }>()

const filters = useFiltersStore()
const groups = useGroupsStore()
const selection = useSelectionStore()
const ui = useUiStore()

const expanded = ref(true)
const hasChildren = computed(() => props.node.children.length > 0)
const active = computed(
  () => filters.selection.kind === 'group' && filters.selection.id === props.node.id
)
const counts = computed(() => groups.counts(props.node.id))

function select(): void {
  filters.selection = { kind: 'group', id: props.node.id }
}

async function rename(): Promise<void> {
  const name = await ui.ask({ title: '重命名分组', initial: props.node.name, confirmLabel: '保存' })
  if (name?.trim()) groups.rename(props.node.id, name)
}

async function addChild(): Promise<void> {
  const name = await ui.ask({ title: `在「${props.node.name}」下新建子分组`, placeholder: '分组名称' })
  if (name?.trim()) {
    groups.add(name, props.node.id)
    expanded.value = true
  }
}

function selectAll(): void {
  selection.set(groups.devicesIn(props.node.id).map((d) => d.serial))
}

function addSelected(): void {
  if (!selection.count) {
    ui.notify('请先在右侧选择要加入该分组的设备', 'error')
    return
  }
  groups.assign(selection.list, props.node.id)
  ui.notify(`已将 ${selection.count} 台设备加入「${props.node.name}」`, 'success')
}

async function remove(): Promise<void> {
  if (await ui.confirm(`删除分组「${props.node.name}」?`, '组内设备会变为未分组,子分组一并删除。')) {
    groups.remove(props.node.id)
  }
}
</script>

<template>
  <div>
    <div class="group-item relative">
      <div
        class="flex cursor-pointer items-center justify-between rounded-lg border-l-2 px-3 py-2.5 transition-colors"
        :class="
          active
            ? 'border-primary bg-white/5 text-white'
            : 'border-transparent text-slate-400 hover:bg-white/5'
        "
        :style="{ marginLeft: `${depth * 16}px` }"
        @click="select"
      >
        <div class="flex items-center gap-2.5 overflow-hidden">
          <button
            v-if="hasChildren"
            class="flex items-center"
            :title="expanded ? '收起' : '展开'"
            @click.stop="expanded = !expanded"
          >
            <span
              class="material-symbols-outlined text-[18px] text-slate-500 transition-transform"
              :class="expanded ? 'rotate-0' : '-rotate-90'"
              >expand_more</span
            >
          </button>
          <span
            v-else
            class="material-symbols-outlined text-[18px]"
            :class="active ? 'text-primary' : 'text-slate-500'"
            >folder_open</span
          >
          <span class="truncate text-sm" :class="active ? 'font-semibold' : 'font-medium'">{{
            node.name
          }}</span>
        </div>
        <span
          class="shrink-0 font-mono text-[10px]"
          :class="active ? 'font-bold text-primary' : 'text-slate-500'"
          >{{ counts.online }}/{{ counts.total }}</span
        >
      </div>
      <div
        class="quick-actions absolute inset-y-0 right-1 items-center gap-1 bg-linear-to-l from-[#0d1220] via-[#0d1220] to-transparent pl-6 pr-2"
      >
        <button class="p-1 hover:text-blue-400" title="重命名" @click.stop="rename">
          <span class="material-symbols-outlined text-base">edit</span>
        </button>
        <button class="p-1 hover:text-blue-400" title="新建子分组" @click.stop="addChild">
          <span class="material-symbols-outlined text-base">create_new_folder</span>
        </button>
        <button class="p-1 hover:text-blue-400" title="把已选设备加入该分组" @click.stop="addSelected">
          <span class="material-symbols-outlined text-base">playlist_add</span>
        </button>
        <button class="p-1 hover:text-blue-400" title="选中全组" @click.stop="selectAll">
          <span class="material-symbols-outlined text-base">task_alt</span>
        </button>
        <button class="p-1 hover:text-red-400" title="删除" @click.stop="remove">
          <span class="material-symbols-outlined text-base">delete</span>
        </button>
      </div>
    </div>
    <div v-if="hasChildren && expanded" class="space-y-0.5">
      <GroupItem v-for="child in node.children" :key="child.id" :node="child" :depth="depth + 1" />
    </div>
  </div>
</template>
