<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useDevicesStore } from '@/stores/devices'
import { useUiStore } from '@/stores/ui'

const { t } = useI18n()
const ui = useUiStore()
const devices = useDevicesStore()

const serial = computed(() => ui.companionSerial)
const device = computed(() => (serial.value ? devices.bySerial.get(serial.value) : undefined))

const qrDataUrl = ref('')
const payloadText = ref('')
const expiresAt = ref(0)
const error = ref('')
const loading = ref(false)
const remainingSec = ref(0)
let timer: ReturnType<typeof setInterval> | null = null

function close(): void {
  ui.companionSerial = null
}

async function load(): Promise<void> {
  if (!serial.value) return
  loading.value = true
  error.value = ''
  try {
    const invite = await window.scrctl.companion.createInvite(serial.value)
    qrDataUrl.value = invite.qrDataUrl
    payloadText.value = JSON.stringify(invite.payload, null, 2)
    expiresAt.value = invite.expiresAt
    tick()
  } catch (e) {
    error.value = e instanceof Error ? e.message : String(e)
    qrDataUrl.value = ''
    payloadText.value = ''
  } finally {
    loading.value = false
  }
}

function tick(): void {
  remainingSec.value = Math.max(0, Math.ceil((expiresAt.value - Date.now()) / 1000))
}

watch(serial, (value) => {
  if (timer) clearInterval(timer)
  timer = null
  if (!value) return
  void load()
  timer = setInterval(tick, 500)
})
</script>

<template>
  <div
    v-if="serial"
    class="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
    @click.self="close"
  >
    <div class="w-full max-w-md rounded-2xl border border-white/10 bg-slate-900 p-5 shadow-2xl">
      <div class="mb-4 flex items-start justify-between gap-3">
        <div>
          <h2 class="text-base font-semibold text-white">{{ t('companion.title') }}</h2>
          <p class="mt-1 text-xs text-slate-400">
            {{ device?.model || serial }}
          </p>
        </div>
        <button class="text-slate-500 hover:text-white" @click="close">
          <span class="material-symbols-outlined text-xl">close</span>
        </button>
      </div>

      <p class="mb-4 text-sm text-slate-300">{{ t('companion.hint') }}</p>

      <div v-if="loading" class="flex h-64 items-center justify-center text-slate-500">
        {{ t('companion.loading') }}
      </div>
      <div v-else-if="error" class="rounded-lg border border-red-500/30 bg-red-500/10 p-3 text-sm text-red-300">
        {{ error }}
      </div>
      <div v-else class="flex flex-col items-center gap-3">
        <img v-if="qrDataUrl" :src="qrDataUrl" :alt="t('companion.qrAlt')" class="rounded-lg bg-white p-2" />
        <p class="text-xs text-slate-400">
          {{ remainingSec > 0 ? t('companion.expiresIn', { n: remainingSec }) : t('companion.expired') }}
        </p>
        <button
          class="rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-white"
          @click="load"
        >
          {{ t('companion.refresh') }}
        </button>
        <details class="w-full">
          <summary class="cursor-pointer text-xs text-slate-500">{{ t('companion.payload') }}</summary>
          <pre class="mt-2 max-h-40 overflow-auto rounded-lg bg-black/40 p-2 text-[10px] text-slate-300">{{
            payloadText
          }}</pre>
        </details>
      </div>
    </div>
  </div>
</template>
