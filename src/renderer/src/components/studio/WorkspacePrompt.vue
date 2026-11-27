<script setup lang="ts">
import { ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { scriptError, useScriptsStore } from '@/stores/scripts'
import { useUiStore } from '@/stores/ui'

const { t } = useI18n()
const scripts = useScriptsStore()
const ui = useUiStore()
const busy = ref(false)

async function choose(): Promise<void> {
  busy.value = true
  try {
    await scripts.chooseWorkspace()
  } catch (error) {
    ui.notify(scriptError(error), 'error')
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <div class="flex min-h-0 flex-1 items-center justify-center p-6">
    <div class="flex w-full max-w-md flex-col items-center gap-4 rounded-xl border border-white/10 bg-[#0d1220] p-8 text-center">
      <div class="flex h-12 w-12 items-center justify-center rounded-xl border border-primary/30 bg-primary/15 text-primary">
        <span class="material-symbols-outlined text-3xl">folder_open</span>
      </div>
      <h2 class="text-sm font-bold text-white">{{ t('studio.workspace.promptTitle') }}</h2>
      <p class="text-xs leading-relaxed text-slate-400">{{ t('studio.workspace.promptDesc') }}</p>
      <button
        type="button"
        :disabled="busy"
        class="flex items-center gap-1.5 rounded-lg bg-primary px-4 py-2 text-xs font-bold text-white shadow-lg shadow-primary/20 transition-colors hover:bg-blue-700 disabled:opacity-60"
        @click="choose"
      >
        <span class="material-symbols-outlined text-[16px]">folder</span>{{ t('studio.workspace.choose') }}
      </button>
      <p class="text-[11px] text-slate-500">{{ t('studio.workspace.settingsHint') }}</p>
    </div>
  </div>
</template>
