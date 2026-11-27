<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { supportedCodecs as codecsOf, type VideoCodec } from '@shared/encoders'
import type { StreamSettings } from '@shared/stream'
import StreamParamsForm from '@/components/StreamParamsForm.vue'
import { useDeviceStreamStore } from '@/stores/deviceStream'
import { useDevicesStore } from '@/stores/devices'
import { useUiStore } from '@/stores/ui'

const { t } = useI18n()
const ui = useUiStore()
const devices = useDevicesStore()
const deviceStream = useDeviceStreamStore()

const device = computed(() => (ui.streamSerial ? devices.bySerial.get(ui.streamSerial) : undefined))
const custom = computed(() => !!ui.streamSerial && deviceStream.isCustom(ui.streamSerial))

const draft = ref<StreamSettings>(deviceStream.defaults())
/** codec types the device reported; unset while unknown, then only the client limit applies */
const supported = ref<readonly VideoCodec[] | undefined>(undefined)
const loading = ref(false)
const readError = ref('')
let loadToken = 0

async function loadSupported(serial: string): Promise<void> {
  const token = ++loadToken
  supported.value = undefined
  readError.value = ''
  if (window.scrctl.mock) return
  loading.value = true
  try {
    const [report] = await window.scrctl.devices.listEncoders([serial])
    if (token !== loadToken) return
    if (!report || report.error) readError.value = report?.error ?? ''
    else supported.value = codecsOf(report.encoders)
  } catch (error) {
    if (token === loadToken) readError.value = error instanceof Error ? error.message : String(error)
  } finally {
    if (token === loadToken) loading.value = false
  }
}

// each time the dialog opens, edit a copy of what the device streams with right now
watch(
  () => ui.streamSerial,
  (serial) => {
    loadToken++
    loading.value = false
    if (!serial) return
    draft.value = deviceStream.paramsOf(serial)
    void loadSupported(serial)
  },
  { immediate: true }
)

const name = computed(() => device.value?.model || ui.streamSerial || '')

function close(): void {
  ui.streamSerial = null
}

function save(): void {
  const serial = ui.streamSerial
  if (!serial) return
  deviceStream.save(serial, draft.value)
  ui.notify(t('streamDialog.saved', { name: name.value }), 'success')
  close()
}

function resetToDefault(): void {
  const serial = ui.streamSerial
  if (!serial) return
  deviceStream.reset(serial)
  ui.notify(t('streamDialog.resetDone', { name: name.value }), 'success')
  close()
}

function onKeydown(e: KeyboardEvent): void {
  if (e.key === 'Escape' && ui.streamSerial && !ui.prompt) close()
}

onMounted(() => window.addEventListener('keydown', onKeydown))
onBeforeUnmount(() => window.removeEventListener('keydown', onKeydown))
</script>

<template>
  <div
    v-if="device"
    class="fixed inset-0 z-40 flex items-center justify-center bg-black/60 p-4"
    @click.self="close"
  >
    <div
      class="flex max-h-[92vh] w-[95vw] max-w-xl flex-col overflow-hidden rounded-xl border border-white/10 bg-[#0d1220] shadow-2xl [&_.material-symbols-outlined]:shrink-0 [&_button]:whitespace-nowrap"
    >
      <div class="flex shrink-0 items-start justify-between gap-3 border-b border-white/10 px-5 py-4">
        <div class="min-w-0 space-y-1">
          <h2 class="text-sm font-bold text-white">{{ t('streamDialog.title') }}</h2>
          <p class="truncate font-mono text-[11px] text-slate-400">{{ device.model }} / {{ device.serial }}</p>
        </div>
        <div class="flex shrink-0 items-center gap-2">
          <span
            class="rounded border px-2 py-0.5 text-[10px]"
            :class="
              custom
                ? 'border-amber-500/30 bg-amber-500/10 text-amber-300'
                : 'border-white/10 bg-white/5 text-slate-400'
            "
            >{{ custom ? t('streamDialog.stateCustom') : t('streamDialog.stateDefault') }}</span
          >
          <button class="text-slate-500 hover:text-white" :title="t('common.close')" @click="close">
            <span class="material-symbols-outlined text-lg">close</span>
          </button>
        </div>
      </div>

      <div class="custom-scrollbar min-h-0 flex-1 space-y-4 overflow-y-auto p-5">
        <p class="text-[11px] text-slate-400">{{ t('streamDialog.desc') }}</p>
        <p v-if="loading" class="text-[11px] text-slate-500">{{ t('streamDialog.loading') }}</p>
        <p v-else-if="readError" class="text-[11px] text-amber-400/90">
          {{ t('streamDialog.readFailed', { error: readError }) }}
        </p>
        <StreamParamsForm v-model="draft" :supported-codecs="supported" />
      </div>

      <div class="flex shrink-0 items-center justify-between border-t border-white/10 bg-[#131929] px-5 py-3">
        <button
          class="flex items-center gap-1 rounded border border-white/10 px-2.5 py-1 text-xs text-slate-400 transition-colors hover:bg-white/5 hover:text-white disabled:cursor-not-allowed disabled:opacity-40"
          :disabled="!custom"
          @click="resetToDefault"
        >
          <span class="material-symbols-outlined text-sm">restart_alt</span>{{ t('streamDialog.resetDefault') }}
        </button>
        <div class="flex items-center gap-3">
          <button
            class="rounded-lg px-4 py-1.5 text-xs font-medium text-slate-400 transition-colors hover:bg-white/5 hover:text-white"
            @click="close"
          >
            {{ t('common.cancel') }}
          </button>
          <button
            class="flex items-center gap-1.5 rounded-lg bg-primary px-5 py-1.5 text-xs font-bold text-white shadow-lg shadow-primary/30 transition-all hover:bg-blue-700"
            @click="save"
          >
            <span class="material-symbols-outlined text-sm">check_circle</span>{{ t('streamDialog.saveReconnect') }}
          </button>
        </div>
      </div>
    </div>
  </div>
</template>
