<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import { scriptError, useScriptsStore } from '@/stores/scripts'
import { useUiStore } from '@/stores/ui'

const { t } = useI18n()
const scripts = useScriptsStore()
const ui = useUiStore()

function icon(path: string): string {
  if (/\.(png|jpe?g|webp|gif|bmp)$/i.test(path)) return 'image'
  if (path.endsWith('.js')) return 'javascript'
  if (path.endsWith('.json')) return 'data_object'
  if (path.endsWith('.yaml') || path.endsWith('.yml')) return 'tune'
  return 'description'
}

async function saveAll(): Promise<void> {
  try {
    await scripts.saveAll()
  } catch (error) {
    ui.notify(scriptError(error), 'error')
  }
}
</script>

<template>
  <div class="flex h-9 shrink-0 items-stretch border-b border-white/5 bg-[#080B14]">
    <div class="custom-scrollbar flex min-w-0 flex-1 items-stretch overflow-x-auto">
      <div
        v-for="tab in scripts.tabs"
        :key="tab.id"
        class="flex h-full shrink-0 cursor-pointer items-center gap-2 whitespace-nowrap border-r border-white/5 px-3 font-code text-xs"
        :class="
          tab.id === scripts.activeId
            ? 'border-t-2 border-t-primary bg-background-dark text-white'
            : 'text-slate-400 hover:text-slate-200'
        "
        @click="scripts.activate(tab.id)"
      >
        <span class="material-symbols-outlined text-[14px] text-blue-300/80">{{ icon(tab.path) }}</span>
        <span>{{ tab.name }}</span>
        <span v-if="scripts.dirty(tab)" class="h-1.5 w-1.5 rounded-full bg-blue-400" :title="t('studio.tabs.unsaved')"></span>
        <button class="rounded text-slate-500 hover:text-white" :title="t('common.close')" @click.stop="scripts.closeTab(tab.id)">
          <span class="material-symbols-outlined text-[14px]">close</span>
        </button>
      </div>
    </div>
    <button
      class="shrink-0 px-3 text-[11px] font-bold text-slate-400 hover:text-white"
      :title="t('studio.tabs.saveAll')"
      @click="saveAll"
    >
      {{ t('studio.tabs.saveAllLabel') }}
    </button>
  </div>
</template>
