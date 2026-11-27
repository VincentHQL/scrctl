<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { useDevicesStore } from '@/stores/devices'
import { useGroupsStore } from '@/stores/groups'
import { useUiStore } from '@/stores/ui'

const { t } = useI18n()
const ui = useUiStore()
const devices = useDevicesStore()
const groups = useGroupsStore()

const device = computed(() => (ui.infoSerial ? devices.bySerial.get(ui.infoSerial) : undefined))
const groupName = computed(() => {
  const id = device.value ? groups.groupOf(device.value.serial) : null
  return id ? (groups.byId.get(id)?.name ?? '-') : t('device.ungrouped')
})

const rows = computed(() => {
  const d = device.value
  if (!d) return []
  return [
    [t('device.infoId'), String(d.number)],
    [t('device.infoSerial'), d.serial],
    [t('device.model'), d.model],
    [t('device.system'), d.androidVersion ? `Android ${d.androidVersion}` : '-'],
    [t('device.connection'), d.connection === 'wifi' ? 'Wi-Fi' : 'USB'],
    [t('device.state'), `${d.state} (${d.rawState})`],
    [t('device.group'), groupName.value]
  ]
})
</script>

<template>
  <div
    v-if="device"
    class="fixed inset-0 z-40 flex items-center justify-center bg-black/60"
    @click.self="ui.infoSerial = null"
  >
    <div class="w-96 space-y-4 rounded-xl border border-white/10 bg-[#0d1220] p-5 shadow-2xl">
      <div class="flex items-center justify-between">
        <h2 class="text-sm font-bold text-white">{{ t('device.infoTitle') }}</h2>
        <button class="text-slate-500 hover:text-white" @click="ui.infoSerial = null">
          <span class="material-symbols-outlined text-lg">close</span>
        </button>
      </div>
      <dl class="space-y-2 text-xs">
        <div v-for="[label, value] in rows" :key="label" class="flex justify-between gap-4">
          <dt class="text-slate-500">{{ label }}</dt>
          <dd class="truncate text-right font-mono text-slate-200">{{ value }}</dd>
        </div>
      </dl>
    </div>
  </div>
</template>
