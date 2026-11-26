<script setup lang="ts">
const apis = [
  { name: 'device.tap(x, y)', detail: '点击屏幕上的坐标' },
  { name: 'device.swipe(x1, y1, x2, y2, ms)', detail: '从一点滑到另一点' },
  { name: 'device.key(name)', detail: '发送按键,例如 home、back' },
  { name: 'device.text(value)', detail: '输入一段文本' },
  { name: 'device.findText(words)', detail: '在画面文字里查找关键词' },
  { name: 'sleep(ms)', detail: '等待若干毫秒' }
]
</script>

<template>
  <aside class="flex w-60 shrink-0 flex-col border-r border-white/5 bg-[#080B14]">
    <div class="flex h-9 shrink-0 items-center px-3">
      <span class="text-[11px] font-bold tracking-wider text-slate-500 uppercase">引擎 API</span>
    </div>
    <p class="px-3 pb-2 text-[11px] leading-relaxed text-slate-500">脚本引擎尚未接入。下面是计划中的接口,现在还不能调用。</p>
    <div class="custom-scrollbar min-h-0 flex-1 space-y-2 overflow-y-auto px-3 pb-3">
      <div v-for="api in apis" :key="api.name" class="rounded-lg border border-white/10 bg-white/5 px-2.5 py-2">
        <p class="font-code text-[11px] text-blue-300">{{ api.name }}</p>
        <p class="mt-1 text-[11px] text-slate-400">{{ api.detail }}</p>
      </div>
    </div>
  </aside>
</template>
