<script setup lang="ts">
import { computed } from 'vue'
import { useDevicesStore } from '@/stores/devices'
import { useFiltersStore } from '@/stores/filters'
import { useSelectionStore } from '@/stores/selection'
import { useSystemStore } from '@/stores/system'
import { useUiStore } from '@/stores/ui'

const system = useSystemStore()
const devices = useDevicesStore()
const filters = useFiltersStore()
const selection = useSelectionStore()
const ui = useUiStore()

const memPercent = computed(() =>
  system.stats.memTotal ? Math.round((system.stats.memUsed / system.stats.memTotal) * 100) : 0
)

function gb(bytes: number): string {
  return (bytes / 1024 ** 3).toFixed(1)
}

function rate(bytesPerSecond: number): string {
  if (bytesPerSecond >= 1024 * 1024) return `${(bytesPerSecond / 1024 / 1024).toFixed(1)} MB/s`
  return `${(bytesPerSecond / 1024).toFixed(0)} KB/s`
}

function barColor(percent: number): string {
  return percent >= 85 ? 'bg-red-500' : percent >= 65 ? 'bg-amber-400' : 'bg-accent-success'
}
</script>

<template>
  <footer class="glass-effect flex h-10 shrink-0 items-center justify-between border-t border-white/5 bg-[#080B14] px-6">
    <div class="flex items-center gap-6">
      <div class="flex items-center gap-2">
        <span class="text-[9px] font-bold tracking-widest text-slate-500 uppercase">CPU LOAD</span>
        <div class="h-1 w-16 overflow-hidden rounded-full bg-slate-800">
          <div class="h-full" :class="barColor(system.stats.cpu)" :style="{ width: `${system.stats.cpu}%` }"></div>
        </div>
        <span class="font-mono text-[9px] text-slate-400">{{ system.stats.cpu }}%</span>
      </div>
      <div class="flex items-center gap-2">
        <span class="text-[9px] font-bold tracking-widest text-slate-500 uppercase">MEM LOAD</span>
        <div class="h-1 w-16 overflow-hidden rounded-full bg-slate-800">
          <div class="h-full" :class="barColor(memPercent)" :style="{ width: `${memPercent}%` }"></div>
        </div>
        <span class="font-mono text-[9px] text-slate-400"
          >{{ gb(system.stats.memUsed) }}G/{{ gb(system.stats.memTotal) }}G ({{ memPercent }}%)</span
        >
      </div>
      <div class="flex items-center gap-2">
        <span class="text-[9px] font-bold tracking-widest text-slate-500 uppercase">NETWORK TRAFFIC</span>
        <span class="flex items-center gap-1 font-mono text-[9px] text-primary">
          <span class="material-symbols-outlined text-[10px]">arrow_upward</span> {{ rate(system.stats.netUp) }}
          <span class="material-symbols-outlined ml-1 text-[10px]">arrow_downward</span>
          {{ rate(system.stats.netDown) }}
        </span>
      </div>
    </div>

    <div class="flex min-w-0 items-center gap-4">
      <span
        v-if="ui.message"
        class="max-w-md truncate text-[11px]"
        :class="
          ui.message.kind === 'error'
            ? 'text-red-400'
            : ui.message.kind === 'success'
              ? 'text-emerald-400'
              : 'text-slate-300'
        "
        >{{ ui.message.text }}</span
      >
      <span class="shrink-0 font-mono text-[10px] text-slate-500"
        >设备 {{ devices.total }} · 在线 {{ devices.onlineCount }} · 显示 {{ filters.filtered.length }} · 已选
        {{ selection.count }}</span
      >
    </div>
  </footer>
</template>
