<script setup lang="ts">
import { languageOf, useScriptsStore } from '@/stores/scripts'

const scripts = useScriptsStore()
</script>

<template>
  <footer
    class="flex h-10 shrink-0 items-center justify-between gap-4 overflow-hidden whitespace-nowrap border-t border-white/5 bg-[#080B14] px-4 font-code text-[11px] text-slate-400"
  >
    <div class="flex min-w-0 items-center gap-4">
      <span class="hidden items-center gap-1 lg:flex">
        <span class="material-symbols-outlined text-[13px]">edit_note</span>
        本地草稿
      </span>
      <button class="flex shrink-0 items-center gap-1 rounded px-1.5 py-0.5 hover:bg-white/10" @click="scripts.showProblems()">
        <span class="material-symbols-outlined text-[13px]">cancel</span>
        {{ scripts.errorCount }} 错误
        <span class="material-symbols-outlined ml-1 text-[13px]">warning</span>
        {{ scripts.warningCount }} 警告
      </button>
    </div>
    <div class="flex shrink-0 items-center gap-4">
      <span>行 {{ scripts.cursor.line }}, 列 {{ scripts.cursor.col }}</span>
      <span class="hidden xl:inline">空格: 2</span>
      <span class="hidden xl:inline">UTF-8</span>
      <span>{{ scripts.activeTab ? languageOf(scripts.activeTab.path) : '纯文本' }}</span>
    </div>
  </footer>
</template>
