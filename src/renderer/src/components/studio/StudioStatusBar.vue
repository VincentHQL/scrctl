<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import { languageOf, useScriptsStore } from '@/stores/scripts'

const { t } = useI18n()
const scripts = useScriptsStore()
</script>

<template>
  <footer
    class="flex h-10 shrink-0 items-center justify-between gap-4 overflow-hidden whitespace-nowrap border-t border-white/5 bg-[#080B14] px-4 font-code text-[11px] text-slate-400"
  >
    <div class="flex min-w-0 items-center gap-4">
      <span class="hidden items-center gap-1 lg:flex">
        <span class="material-symbols-outlined text-[13px]">edit_note</span>
        {{ t('studio.status.draft') }}
      </span>
      <button class="flex shrink-0 items-center gap-1 rounded px-1.5 py-0.5 hover:bg-white/10" @click="scripts.showProblems()">
        <span class="material-symbols-outlined text-[13px]">cancel</span>
        {{ t('studio.status.errors', { n: scripts.errorCount }, scripts.errorCount) }}
        <span class="material-symbols-outlined ml-1 text-[13px]">warning</span>
        {{ t('studio.status.warnings', { n: scripts.warningCount }, scripts.warningCount) }}
      </button>
    </div>
    <div class="flex shrink-0 items-center gap-4">
      <template v-if="scripts.activeTab?.kind !== 'image'">
        <span>{{ t('studio.status.position', { line: scripts.cursor.line, col: scripts.cursor.col }) }}</span>
        <span class="hidden xl:inline">{{ t('studio.status.spaces', { n: 2 }) }}</span>
        <span class="hidden xl:inline">UTF-8</span>
      </template>
      <span>{{ scripts.activeTab ? languageOf(scripts.activeTab.path) : t('studio.plainText') }}</span>
    </div>
  </footer>
</template>
