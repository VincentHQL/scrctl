<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useFiltersStore } from '@/stores/filters'
import { useGroupsStore, type GroupNode } from '@/stores/groups'
import { useSelectionStore } from '@/stores/selection'
import { useUiStore } from '@/stores/ui'

const props = defineProps<{ node: GroupNode; depth: number }>()

const { t } = useI18n()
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
  const name = await ui.ask({ title: t('group.rename'), initial: props.node.name, confirmLabel: t('common.save') })
  if (name?.trim()) groups.rename(props.node.id, name)
}

async function addChild(): Promise<void> {
  const name = await ui.ask({
    title: t('group.newChildTitle', { name: props.node.name }),
    placeholder: t('sidebar.groupName')
  })
  if (name?.trim()) {
    groups.add(name, props.node.id)
    expanded.value = true
  }
}

const memberSerials = computed(() => groups.devicesIn(props.node.id).map((d) => d.serial))
/** true when the group (with its subgroups) has devices and all of them are selected */
const allSelected = computed(() => memberSerials.value.length > 0 && memberSerials.value.every((s) => selection.has(s)))

/** Selects the whole group, or deselects it when it is selected already. Devices of other groups stay as they are. */
function toggleSelectAll(): void {
  const members = memberSerials.value
  if (!members.length) return
  if (allSelected.value) selection.set(selection.list.filter((s) => !members.includes(s)))
  else selection.add(members)
}

function addSelected(): void {
  if (!selection.count) {
    ui.notify(t('group.needSelection'), 'error')
    return
  }
  groups.assign(selection.list, props.node.id)
  ui.notify(t('group.added', { n: selection.count, name: props.node.name }, selection.count), 'success')
}

async function remove(): Promise<void> {
  if (await ui.confirm(t('group.deleteTitle', { name: props.node.name }), t('group.deleteMessage'))) {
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
            :title="expanded ? t('group.collapse') : t('group.expand')"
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
        <button class="p-1 hover:text-blue-400" :title="t('group.renameShort')" @click.stop="rename">
          <span class="material-symbols-outlined text-base">edit</span>
        </button>
        <button class="p-1 hover:text-blue-400" :title="t('group.newChild')" @click.stop="addChild">
          <span class="material-symbols-outlined text-base">create_new_folder</span>
        </button>
        <button class="p-1 hover:text-blue-400" :title="t('group.addSelected')" @click.stop="addSelected">
          <span class="material-symbols-outlined text-base">playlist_add</span>
        </button>
        <button
          class="p-1 hover:text-blue-400"
          :title="allSelected ? t('group.deselectAll') : t('group.selectAll')"
          @click.stop="toggleSelectAll"
        >
          <span class="material-symbols-outlined text-base">{{ allSelected ? 'deselect' : 'task_alt' }}</span>
        </button>
        <button class="p-1 hover:text-red-400" :title="t('common.delete')" @click.stop="remove">
          <span class="material-symbols-outlined text-base">delete</span>
        </button>
      </div>
    </div>
    <div v-if="hasChildren && expanded" class="space-y-0.5">
      <GroupItem v-for="child in node.children" :key="child.id" :node="child" :depth="depth + 1" />
    </div>
  </div>
</template>
