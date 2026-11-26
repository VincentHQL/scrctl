<script setup lang="ts">
import { computed } from 'vue'

const props = defineProps<{ page: string }>()

const titles: Record<string, string> = {
  tasks: '任务调度',
  scripts: '脚本中心'
}
const title = computed(() => titles[props.page] ?? props.page)
</script>

<template>
  <div class="flex h-full flex-col items-center justify-center gap-3 text-slate-400">
    <span class="material-symbols-outlined text-5xl text-slate-600">construction</span>
    <h1 class="text-lg font-bold text-white">{{ title }}</h1>
    <p class="text-sm">该窗口尚未实现。</p>
  </div>
</template>
