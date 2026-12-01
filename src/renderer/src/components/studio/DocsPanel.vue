<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

const { t } = useI18n()

const apis = computed(() => [
  { name: 'device.tap(x, y)', detail: t('studio.docs.tap') },
  { name: 'device.swipe(x1, y1, x2, y2, ms)', detail: t('studio.docs.swipe') },
  { name: 'device.key(name)', detail: t('studio.docs.key') },
  { name: 'device.text(value)', detail: t('studio.docs.text') },
  { name: 'device.findText(words)', detail: t('studio.docs.findText') },
  { name: 'sleep(ms)', detail: t('studio.docs.sleep') }
])
</script>

<template>
  <aside class="flex min-w-0 flex-1 flex-col border-r border-white/5 bg-[#080B14]">
    <div class="flex h-9 shrink-0 items-center px-3">
      <span class="text-[11px] font-bold tracking-wider text-slate-500 uppercase">{{ t('studio.docs.title') }}</span>
    </div>
    <p class="px-3 pb-2 text-[11px] leading-relaxed text-slate-500">{{ t('studio.docs.notice') }}</p>
    <div class="custom-scrollbar min-h-0 flex-1 space-y-2 overflow-y-auto px-3 pb-3">
      <div v-for="api in apis" :key="api.name" class="rounded-lg border border-white/10 bg-white/5 px-2.5 py-2">
        <p class="font-code text-[11px] text-blue-300">{{ api.name }}</p>
        <p class="mt-1 text-[11px] text-slate-400">{{ api.detail }}</p>
      </div>
    </div>
  </aside>
</template>
