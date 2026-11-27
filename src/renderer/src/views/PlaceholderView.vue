<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

const props = defineProps<{ page: string }>()
const { t, te } = useI18n()

const title = computed(() => (te(`placeholder.titles.${props.page}`) ? t(`placeholder.titles.${props.page}`) : props.page))
</script>

<template>
  <div class="flex h-full flex-col items-center justify-center gap-3 text-slate-400">
    <span class="material-symbols-outlined text-5xl text-slate-600">construction</span>
    <h1 class="text-lg font-bold text-white">{{ title }}</h1>
    <p class="text-sm">{{ t('placeholder.notImplemented') }}</p>
  </div>
</template>
