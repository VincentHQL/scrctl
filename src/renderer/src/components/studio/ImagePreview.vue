<script setup lang="ts">
import { onBeforeUnmount, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'

const props = defineProps<{ src: string; path: string }>()

const { t } = useI18n()
const width = ref(0)
const height = ref(0)
const failed = ref(false)

function onLoad(event: Event): void {
  const img = event.target as HTMLImageElement
  width.value = img.naturalWidth
  height.value = img.naturalHeight
  failed.value = false
}

function onError(): void {
  failed.value = true
  width.value = 0
  height.value = 0
}

watch(
  () => props.src,
  () => {
    failed.value = false
    width.value = 0
    height.value = 0
  }
)

onBeforeUnmount(() => {
  width.value = 0
  height.value = 0
})
</script>

<template>
  <div class="flex h-full min-h-0 flex-col bg-[#0b0f1a]">
    <div class="flex min-h-0 flex-1 items-center justify-center overflow-auto p-6">
      <div
        v-if="failed"
        class="flex flex-col items-center gap-2 text-slate-500"
      >
        <span class="material-symbols-outlined text-4xl text-slate-600">broken_image</span>
        <p class="text-sm">{{ path }}</p>
      </div>
      <div
        v-else
        class="relative max-h-full max-w-full rounded-sm shadow-[0_0_0_1px_rgba(255,255,255,0.06)]"
        style="
          background-color: #1a1f2e;
          background-image:
            linear-gradient(45deg, #141824 25%, transparent 25%),
            linear-gradient(-45deg, #141824 25%, transparent 25%),
            linear-gradient(45deg, transparent 75%, #141824 75%),
            linear-gradient(-45deg, transparent 75%, #141824 75%);
          background-size: 16px 16px;
          background-position: 0 0, 0 8px, 8px -8px, -8px 0;
        "
      >
        <img
          :src="src"
          :alt="path"
          class="block max-h-[min(100%,calc(100vh-12rem))] max-w-full object-contain"
          draggable="false"
          @load="onLoad"
          @error="onError"
        />
      </div>
    </div>
    <div
      class="flex shrink-0 items-center justify-between gap-3 border-t border-white/5 px-4 py-2 font-code text-[11px] text-slate-500"
    >
      <span>{{ t('studio.imageHint') }}</span>
      <span v-if="width && height">{{ t('studio.imageSize', { w: width, h: height }) }}</span>
    </div>
  </div>
</template>
