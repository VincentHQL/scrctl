<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { useDevicesStore } from '@/stores/devices'
import { useScriptsStore } from '@/stores/scripts'
import { useUiStore } from '@/stores/ui'

const scripts = useScriptsStore()
const devices = useDevicesStore()
const ui = useUiStore()
const menuOpen = ref(false)
const root = ref<HTMLElement | null>(null)

const selected = computed(() => devices.list.find((device) => device.serial === scripts.deviceSerial) ?? null)

const label = computed(() => {
  if (!selected.value) return '选择设备'
  return selected.value.model || selected.value.serial
})

function pick(serial: string): void {
  scripts.deviceSerial = serial
  menuOpen.value = false
}

function run(): void {
  if (!selected.value) {
    ui.notify('请先选择一台设备', 'error')
    menuOpen.value = true
    return
  }
  const device = selected.value
  scripts.runTest(`${device.model || device.serial} #${device.number}`)
}

function onPointerDown(event: PointerEvent): void {
  if (!root.value?.contains(event.target as Node)) menuOpen.value = false
}

onMounted(() => document.addEventListener('pointerdown', onPointerDown))
onUnmounted(() => document.removeEventListener('pointerdown', onPointerDown))

const layoutButton = 'rounded p-1 text-slate-400 transition-colors hover:bg-white/10 hover:text-white'
</script>

<template>
  <header class="flex h-10 shrink-0 items-center justify-between gap-2 overflow-hidden border-b border-white/5 bg-[#080B14] px-3">
    <div class="flex min-w-0 items-center gap-2">
      <span class="material-symbols-outlined text-lg text-blue-400">code</span>
      <span class="shrink-0 text-xs font-bold whitespace-nowrap text-white">脚本库</span>
    </div>
    <div class="flex shrink-0 items-center gap-2">
      <div class="hidden items-center gap-0.5 md:flex">
        <button :class="[layoutButton, scripts.showLeft ? 'text-blue-300' : '']" title="切换侧边栏" @click="scripts.showLeft = !scripts.showLeft">
          <span class="material-symbols-outlined text-[16px]">dock_to_right</span>
        </button>
        <button :class="[layoutButton, scripts.showBottom ? 'text-blue-300' : '']" title="切换底部面板" @click="scripts.showBottom = !scripts.showBottom">
          <span class="material-symbols-outlined text-[16px]">dock_to_bottom</span>
        </button>
        <button :class="[layoutButton, scripts.showRight ? 'text-blue-300' : '']" title="切换 AI 助手" @click="scripts.showRight = !scripts.showRight">
          <span class="material-symbols-outlined text-[16px]">dock_to_left</span>
        </button>
      </div>
      <div class="mx-1 hidden h-4 w-px bg-white/10 md:block"></div>
      <div ref="root" class="relative shrink-0">
        <button
          class="flex items-center gap-1.5 rounded-lg border border-white/10 bg-white/5 px-2 py-1 text-xs text-slate-200 hover:bg-white/10"
          type="button"
          @click="menuOpen = !menuOpen"
        >
          <span
            class="h-1.5 w-1.5 rounded-full"
            :class="selected?.state === 'online' ? 'bg-accent-success' : 'bg-slate-500'"
          ></span>
          <span class="material-symbols-outlined text-[14px] text-slate-400">smartphone</span>
          <span class="max-w-[140px] truncate font-code text-[11px]">{{ label }}</span>
          <span v-if="selected" class="hidden shrink-0 rounded border border-white/10 px-1 font-code text-[10px] text-slate-500 lg:inline"
            >#{{ selected.number }}</span
          >
          <span class="material-symbols-outlined text-[13px] text-slate-500">expand_more</span>
        </button>
        <div
          v-if="menuOpen"
          class="absolute right-0 z-30 mt-1 max-h-64 w-64 overflow-y-auto rounded-lg border border-white/10 bg-[#0d1220] p-1 shadow-xl custom-scrollbar"
        >
          <button
            v-for="device in devices.list"
            :key="device.serial"
            class="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs hover:bg-white/5"
            :class="device.serial === scripts.deviceSerial ? 'text-blue-300' : 'text-slate-300'"
            @click="pick(device.serial)"
          >
            <span class="h-1.5 w-1.5 rounded-full" :class="device.state === 'online' ? 'bg-accent-success' : 'bg-slate-500'"></span>
            <span class="truncate">{{ device.model || device.serial }}</span>
            <span class="ml-auto font-code text-[10px] text-slate-500">#{{ device.number }}</span>
          </button>
          <p v-if="!devices.list.length" class="px-2 py-2 text-xs text-slate-500">没有设备</p>
        </div>
      </div>
      <button
        class="flex shrink-0 items-center gap-1 rounded-md bg-primary px-3 py-1.5 text-xs font-bold whitespace-nowrap text-white shadow-lg shadow-primary/20 transition-colors hover:bg-blue-700"
        type="button"
        @click="run"
      >
        <span class="material-symbols-outlined text-[14px]">play_arrow</span>
        下发测试运行
      </button>
    </div>
  </header>
</template>
