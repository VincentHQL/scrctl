<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { useScriptsStore, type StudioActivity } from '@/stores/scripts'

const { t } = useI18n()
const scripts = useScriptsStore()

const items = computed<{ id: StudioActivity; icon: string; title: string }[]>(() => [
  { id: 'explorer', icon: 'files', title: t('studio.activity.explorer') },
  { id: 'search', icon: 'search', title: t('studio.activity.search') },
  { id: 'docs', icon: 'menu_book', title: t('studio.activity.docs') }
])

function select(id: StudioActivity): void {
  if (scripts.activity === id && scripts.showLeft) {
    scripts.showLeft = false
    return
  }
  scripts.activity = id
  scripts.showLeft = true
}
</script>

<template>
  <nav class="flex w-12 shrink-0 flex-col items-center border-r border-white/5 bg-[#080B14] py-2">
    <div class="flex w-full flex-col items-center gap-1">
      <button
        v-for="item in items"
        :key="item.id"
        :title="item.title"
        class="flex h-11 w-full items-center justify-center border-l-2 transition-colors"
        :class="
          scripts.activity === item.id && scripts.showLeft
            ? 'border-primary bg-primary/10 text-blue-300'
            : 'border-transparent text-slate-500 hover:text-white'
        "
        @click="select(item.id)"
      >
        <span class="material-symbols-outlined text-[22px]">{{ item.icon }}</span>
      </button>
    </div>
  </nav>
</template>
