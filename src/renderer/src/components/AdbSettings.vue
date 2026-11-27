<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import {
  adbServerArgs,
  formatServerAddress,
  isLocalHost,
  parseAdbConfig,
  type AdbForm,
  type AdbInfo,
  type AdbTestResult
} from '@shared/adb'
import { useUiStore } from '@/stores/ui'

/** The "ADB & connection" tab of the settings: which adb server to use (-H / -P) and which adb executable. */
const form = defineModel<AdbForm>({ required: true })

const { t, te } = useI18n()
const ui = useUiStore()

const info = ref<AdbInfo | null>(null)
const testing = ref(false)
const result = ref<AdbTestResult | null>(null)
const restarting = ref(false)

const parsed = computed(() => parseAdbConfig(form.value))
const error = computed(() => ('error' in parsed.value ? parsed.value.error : null))
const config = computed(() => ('config' in parsed.value ? parsed.value.config : null))

/** a server on another machine, judged from what is typed (the defaults are this machine) */
const remote = computed(() => !!config.value?.host && !isLocalHost(config.value.host))

/** the adb command line the settings stand for */
const command = computed(() =>
  config.value ? ['adb', ...adbServerArgs(config.value), 'devices'].join(' ') : ''
)

const sourceLabel = computed(() => (info.value ? t(`settings.adb.source.${info.value.source}`) : ''))

async function refreshInfo(): Promise<void> {
  info.value = (await window.scrctl.adb.get()).info
}

onMounted(() => void refreshInfo())

function patch(change: Partial<AdbForm>): void {
  form.value = { ...form.value, ...change }
  result.value = null
}

async function browse(): Promise<void> {
  const path = await window.scrctl.dialogs.pickFile({ title: t('settings.adb.pickTitle') })
  if (path) patch({ path })
}

function reasonText(code: string): string {
  const key = `settings.adb.reason.${code}`
  return te(key) ? t(key) : code
}

async function runTest(): Promise<void> {
  if (!config.value || testing.value) return
  testing.value = true
  result.value = null
  try {
    const outcome = await window.scrctl.adb.test(config.value)
    if (outcome.ok) result.value = outcome.result
    else ui.notify(t(`settings.adb.errors.${outcome.error}`), 'error')
  } finally {
    testing.value = false
  }
}

async function restart(): Promise<void> {
  if (restarting.value || !info.value?.local) return
  restarting.value = true
  try {
    const ok = await window.scrctl.adb.restartServer()
    ui.notify(ok ? t('settings.adb.restarted') : t('settings.adb.restartFailed'), ok ? 'success' : 'error')
  } finally {
    restarting.value = false
  }
}

const inputClass =
  'w-full rounded border bg-[#131929] px-2.5 py-1.5 font-mono text-xs text-white outline-none focus:border-primary'
</script>

<template>
  <div class="space-y-6">
    <!-- adb server -->
    <div class="flex items-center justify-between border-b border-white/5 pb-3">
      <div class="space-y-0.5">
        <h4 class="flex items-center gap-2 text-xs font-bold tracking-wider text-white uppercase">
          {{ t('settings.adb.serverTitle') }}
          <span
            class="rounded border px-2 py-0.5 text-[10px] font-normal"
            :class="
              remote
                ? 'border-amber-400/30 bg-amber-400/15 text-amber-300'
                : 'border-primary/30 bg-primary/20 text-blue-300'
            "
          >
            {{ remote ? t('settings.adb.modeRemote') : t('settings.adb.modeLocal') }}
          </span>
        </h4>
        <p class="text-xs text-slate-400">{{ t('settings.adb.serverDesc') }}</p>
      </div>
    </div>

    <div class="grid grid-cols-[1fr_9rem] gap-3">
      <div class="space-y-1.5 rounded-lg border border-white/10 bg-white/5 p-3">
        <label class="text-xs font-bold text-slate-300">{{ t('settings.adb.host') }}</label>
        <input
          :value="form.host"
          type="text"
          spellcheck="false"
          autocomplete="off"
          :placeholder="t('settings.adb.hostPlaceholder')"
          :class="[inputClass, error === 'invalidHost' ? 'border-red-500/60' : 'border-white/10']"
          @input="patch({ host: ($event.target as HTMLInputElement).value })"
        />
      </div>
      <div class="space-y-1.5 rounded-lg border border-white/10 bg-white/5 p-3">
        <label class="text-xs font-bold text-slate-300">{{ t('settings.adb.port') }}</label>
        <input
          :value="form.port"
          type="text"
          inputmode="numeric"
          spellcheck="false"
          autocomplete="off"
          :placeholder="t('settings.adb.portPlaceholder')"
          :class="[inputClass, error === 'invalidPort' ? 'border-red-500/60' : 'border-white/10']"
          @input="patch({ port: ($event.target as HTMLInputElement).value })"
        />
      </div>
    </div>

    <p v-if="error === 'invalidHost' || error === 'invalidPort'" class="-mt-3 text-[11px] text-red-400">
      {{ t(`settings.adb.errors.${error}`) }}
    </p>

    <div v-if="command" class="flex items-center gap-2 text-[11px] text-slate-400">
      <span class="shrink-0">{{ t('settings.adb.command') }}</span>
      <code class="min-w-0 truncate rounded border border-white/10 bg-[#080B14] px-2 py-1 font-mono text-slate-200">
        {{ command }}
      </code>
    </div>

    <!-- what a remote server means -->
    <div v-if="remote" class="space-y-1.5 rounded-lg border border-amber-400/20 bg-amber-400/5 p-3">
      <div class="flex items-center gap-1.5 text-xs font-bold text-amber-300">
        <span class="material-symbols-outlined text-sm">warning</span>{{ t('settings.adb.remoteTitle') }}
      </div>
      <ul class="list-disc space-y-1 pl-5 text-[11px] leading-relaxed whitespace-normal text-slate-400">
        <li>{{ t('settings.adb.remote1') }}</li>
        <li>{{ t('settings.adb.remote2') }}</li>
        <li>{{ t('settings.adb.remote3') }}</li>
        <li>{{ t('settings.adb.remote4') }}</li>
      </ul>
    </div>

    <!-- connection test -->
    <div class="space-y-2">
      <div class="flex items-center gap-2">
        <button
          type="button"
          class="flex items-center gap-1.5 rounded-lg border border-white/10 px-3 py-1.5 text-xs text-slate-200 transition-colors hover:bg-white/5 hover:text-white disabled:cursor-not-allowed disabled:opacity-50"
          :disabled="!config || testing"
          @click="runTest"
        >
          <span class="material-symbols-outlined text-sm" :class="{ 'animate-spin': testing }">{{
            testing ? 'progress_activity' : 'network_check'
          }}</span>
          {{ testing ? t('settings.adb.testing') : t('settings.adb.test') }}
        </button>
        <button
          type="button"
          class="flex items-center gap-1.5 rounded-lg border border-white/10 px-3 py-1.5 text-xs text-slate-200 transition-colors hover:bg-white/5 hover:text-white disabled:cursor-not-allowed disabled:opacity-50"
          :disabled="restarting || !info?.local"
          :title="info && !info.local ? t('settings.adb.restartRemote') : ''"
          @click="restart"
        >
          <span class="material-symbols-outlined text-sm" :class="{ 'animate-spin': restarting }">restart_alt</span>
          {{ restarting ? t('settings.adb.restarting') : t('settings.adb.restart') }}
        </button>
      </div>

      <div
        v-if="result"
        class="space-y-1 rounded-lg border p-3 text-[11px] whitespace-normal"
        :class="
          result.ok
            ? 'border-accent-success/30 bg-accent-success/10 text-slate-200'
            : 'border-red-500/30 bg-red-500/10 text-slate-200'
        "
      >
        <div class="flex items-center gap-1.5 text-xs font-bold" :class="result.ok ? 'text-accent-success' : 'text-red-400'">
          <span class="material-symbols-outlined text-sm">{{ result.ok ? 'check_circle' : 'error' }}</span>
          <template v-if="result.ok">
            {{ t('settings.adb.testOk', { address: formatServerAddress(result), ms: result.ms }) }}
          </template>
          <template v-else>
            {{ t('settings.adb.testFail', { address: formatServerAddress(result), reason: reasonText(result.error ?? '') }) }}
          </template>
        </div>
        <div v-if="result.protocol" class="text-slate-400">{{ t('settings.adb.testProtocol', { n: result.protocol }) }}</div>
        <div v-if="result.devices !== undefined" class="text-slate-400">
          {{ t('settings.adb.testDevices', { n: result.devices }) }}
        </div>
        <div class="font-mono text-slate-400" :class="{ 'text-red-400!': !result.adbVersion }">
          {{ result.adbVersion ? t('settings.adb.testClient', { version: result.adbVersion }) : t('settings.adb.testClientMissing') }}
        </div>
      </div>
    </div>

    <!-- adb executable -->
    <div class="flex items-center justify-between border-b border-white/5 pb-3">
      <div class="space-y-0.5">
        <h4 class="text-xs font-bold tracking-wider text-white uppercase">{{ t('settings.adb.exeTitle') }}</h4>
        <p class="text-xs text-slate-400">{{ t('settings.adb.exeDesc') }}</p>
      </div>
    </div>

    <div class="space-y-1.5 rounded-lg border border-white/10 bg-white/5 p-3">
      <label class="text-xs font-bold text-slate-300">{{ t('settings.adb.exePath') }}</label>
      <div class="flex gap-2">
        <input
          :value="form.path"
          type="text"
          spellcheck="false"
          autocomplete="off"
          :placeholder="t('settings.adb.exePlaceholder')"
          :class="inputClass"
          class="border-white/10"
          @input="patch({ path: ($event.target as HTMLInputElement).value })"
        />
        <button
          type="button"
          class="shrink-0 rounded-lg border border-white/10 px-3 py-1.5 text-xs text-slate-200 transition-colors hover:bg-white/5 hover:text-white"
          @click="browse"
        >
          {{ t('settings.adb.browse') }}
        </button>
        <button
          v-if="form.path"
          type="button"
          class="shrink-0 rounded-lg px-2 py-1.5 text-xs text-slate-400 transition-colors hover:bg-white/5 hover:text-white"
          @click="patch({ path: '' })"
        >
          {{ t('settings.adb.clear') }}
        </button>
      </div>
      <div v-if="info" class="space-y-0.5 pt-1 text-[11px] text-slate-500">
        <div>
          {{ t('settings.adb.inUse') }}
          <code class="font-mono break-all text-slate-300">{{ info.path }}</code>
          <span class="text-slate-500"> ({{ sourceLabel }})</span>
        </div>
        <div v-if="form.path !== (info.source === 'custom' ? info.path : '')">{{ t('settings.adb.inUseNote') }}</div>
      </div>
    </div>

    <p class="text-[11px] text-slate-500">{{ t('settings.adb.applyNote') }}</p>
  </div>
</template>
