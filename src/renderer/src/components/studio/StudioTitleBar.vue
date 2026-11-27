<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useDevicesStore } from '@/stores/devices'
import { scriptError, useScriptsStore } from '@/stores/scripts'
import { useUiStore } from '@/stores/ui'

const { t } = useI18n()
const scripts = useScriptsStore()
const devices = useDevicesStore()
const ui = useUiStore()
const menuOpen = ref(false)
const root = ref<HTMLElement | null>(null)

const selected = computed(() => devices.list.find((device) => device.serial === scripts.deviceSerial) ?? null)

const label = computed(() => {
  if (!selected.value) return t('studio.title.pickDevice')
  return selected.value.model || selected.value.serial
})

function pick(serial: string): void {
  scripts.deviceSerial = serial
  menuOpen.value = false
}

function run(): void {
  if (scripts.testing) {
    scripts.stopTest()
    return
  }
  if (!selected.value) {
    ui.notify(t('studio.title.needDevice'), 'error')
    menuOpen.value = true
    return
  }
  if (selected.value.state !== 'online') {
    ui.notify(t('studio.title.needDevice'), 'error')
    return
  }
  const device = selected.value
  void scripts.runTest(device.serial, `${device.model || device.serial} #${device.number}`)
}

function onPointerDown(event: PointerEvent): void {
  if (!root.value?.contains(event.target as Node)) menuOpen.value = false
}

onMounted(() => document.addEventListener('pointerdown', onPointerDown))
onUnmounted(() => document.removeEventListener('pointerdown', onPointerDown))

const workspaceName = computed(() => scripts.workspace?.split(/[\\/]/).filter(Boolean).pop() ?? '')
const editing = computed(() => scripts.stage === 'editing')

async function backToProjects(): Promise<void> {
  try {
    await scripts.closeProject()
  } catch (error) {
    ui.notify(scriptError(error), 'error')
  }
}

const layoutButton = 'rounded p-1 text-slate-400 transition-colors hover:bg-white/10 hover:text-white'
</script>

<template>
  <header class="relative z-40 flex h-10 shrink-0 items-center justify-between gap-2 border-b border-white/5 bg-[#080B14] px-3">
    <div class="flex min-w-0 items-center gap-2">
      <span class="material-symbols-outlined text-lg text-blue-400">code</span>
      <span class="shrink-0 text-xs font-bold whitespace-nowrap text-white">{{ t('toolbar.scripts') }}</span>
      <template v-if="editing">
        <span class="mx-1 h-4 w-px shrink-0 bg-white/10"></span>
        <span class="hidden max-w-[160px] shrink-0 truncate text-[11px] text-slate-500 lg:inline" :title="scripts.workspace ?? ''">{{ workspaceName }}</span>
        <span class="hidden shrink-0 text-slate-600 lg:inline">/</span>
        <span class="min-w-0 truncate font-code text-[11px] text-slate-200" :title="scripts.activeProject ?? ''">{{ scripts.activeProject }}</span>
        <button
          type="button"
          class="ml-1 flex shrink-0 items-center gap-1 rounded-md border border-white/10 px-2 py-1 text-[11px] whitespace-nowrap text-slate-300 transition-colors hover:bg-white/10 hover:text-white"
          @click="backToProjects"
        >
          <span class="material-symbols-outlined text-[14px]">swap_horiz</span>{{ t('studio.title.switchProject') }}
        </button>
      </template>
    </div>
    <div v-if="editing" class="flex shrink-0 items-center gap-2">
      <div class="hidden items-center gap-0.5 md:flex">
        <button :class="[layoutButton, scripts.showLeft ? 'text-blue-300' : '']" :title="t('studio.title.toggleLeft')" @click="scripts.showLeft = !scripts.showLeft">
          <span class="material-symbols-outlined text-[16px]">dock_to_right</span>
        </button>
        <button :class="[layoutButton, scripts.showBottom ? 'text-blue-300' : '']" :title="t('studio.title.toggleBottom')" @click="scripts.showBottom = !scripts.showBottom">
          <span class="material-symbols-outlined text-[16px]">dock_to_bottom</span>
        </button>
        <button :class="[layoutButton, scripts.showRight ? 'text-blue-300' : '']" :title="t('studio.title.toggleRight')" @click="scripts.showRight = !scripts.showRight">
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
          <p v-if="!devices.list.length" class="px-2 py-2 text-xs text-slate-500">{{ t('studio.title.noDevices') }}</p>
        </div>
      </div>
      <button
        class="flex shrink-0 items-center gap-1 rounded-md bg-primary px-3 py-1.5 text-xs font-bold whitespace-nowrap text-white shadow-lg shadow-primary/20 transition-colors hover:bg-blue-700"
        type="button"
        @click="run"
      >
        <span class="material-symbols-outlined text-[14px]">{{ scripts.testing ? 'stop' : 'play_arrow' }}</span>
        {{ scripts.testing ? t('studio.title.stopTest') : t('studio.title.runTest') }}
      </button>
    </div>
  </header>
</template>
