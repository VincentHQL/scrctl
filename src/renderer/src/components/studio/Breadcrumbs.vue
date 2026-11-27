<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { useScriptsStore } from '@/stores/scripts'

const { t } = useI18n()
const scripts = useScriptsStore()

const parts = computed(() => {
  const tab = scripts.activeTab
  if (!tab) return []
  return [tab.project, ...tab.path.split('/')]
})

const symbol = computed(() => {
  const tab = scripts.activeTab
  if (!tab || !tab.path.endsWith('.js')) return null
  const lines = tab.content.split('\n').slice(0, scripts.cursor.line)
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    const match = lines[index]?.match(/(?:async\s+)?function\s+([A-Za-z_$][\w$]*)/)
    if (match?.[1]) return match[1]
  }
  return null
})
</script>

<template>
  <div
    class="flex h-7 shrink-0 items-center gap-1 overflow-hidden whitespace-nowrap border-b border-white/5 px-4 font-code text-xs text-slate-500"
  >
    <template v-if="parts.length">
      <template v-for="(part, index) in parts" :key="`${part}-${index}`">
        <span v-if="index" class="material-symbols-outlined text-[13px] text-slate-600">chevron_right</span>
        <span class="shrink-0" :class="index === parts.length - 1 ? 'text-slate-200' : ''">{{ part }}</span>
      </template>
      <template v-if="symbol">
        <span class="material-symbols-outlined text-[13px] text-slate-600">chevron_right</span>
        <span class="flex shrink-0 items-center gap-1 text-blue-300">
          <span class="material-symbols-outlined text-[13px]">functions</span>
          {{ symbol }}
        </span>
      </template>
    </template>
    <span v-else>{{ t('studio.noFileOpen') }}</span>
  </div>
</template>
