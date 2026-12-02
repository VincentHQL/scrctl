<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { scriptError, useScriptsStore } from '@/stores/scripts'
import { useUiStore } from '@/stores/ui'

const { t } = useI18n()
const scripts = useScriptsStore()
const ui = useUiStore()

const results = computed(() => {
  const query = scripts.searchQuery.trim().toLowerCase()
  if (!query) return scripts.files
  return scripts.files.filter(
    (file) => file.name.toLowerCase().includes(query) || file.path.toLowerCase().includes(query) || file.project.toLowerCase().includes(query)
  )
})

async function open(project: string, path: string): Promise<void> {
  try {
    await scripts.openFile(project, path)
  } catch (error) {
    ui.notify(scriptError(error), 'error')
  }
}
</script>

<template>
  <aside class="flex min-w-0 flex-1 flex-col border-r border-white/5 bg-[#080B14]">
    <div class="flex h-9 shrink-0 items-center px-3">
      <span class="text-[11px] font-bold tracking-wider text-slate-500 uppercase">{{ t('studio.search.title') }}</span>
    </div>
    <div class="px-3 pb-2">
      <input
        v-model="scripts.searchQuery"
        class="w-full rounded-lg border border-white/10 bg-white/5 px-3 py-1.5 text-xs text-white placeholder-slate-500 outline-none focus:ring-1 focus:ring-primary"
        :placeholder="t('studio.search.placeholder')"
        type="text"
      />
    </div>
    <div class="custom-scrollbar min-h-0 flex-1 space-y-0.5 overflow-y-auto px-2 pb-3">
      <button
        v-for="file in results"
        :key="`${file.project}/${file.path}`"
        class="flex w-full flex-col rounded-md px-2 py-1.5 text-left hover:bg-white/5"
        @click="open(file.project, file.path)"
      >
        <span class="truncate font-code text-xs text-slate-200">{{ file.name }}</span>
        <span class="truncate text-[10px] text-slate-500">{{ file.project }}/{{ file.path }}</span>
      </button>
      <p v-if="!results.length" class="px-2 py-2 text-xs text-slate-600">{{ t('studio.search.noMatch') }}</p>
    </div>
  </aside>
</template>
