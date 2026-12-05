<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import {
  DEFAULT_SETTINGS,
  EDITOR_FONT_SIZE_RANGE,
  UI_ZOOM_OPTIONS,
  useSettingsStore,
  type AppSettings,
  type ThemeMode
} from '@/stores/settings'
import { scriptError } from '@/stores/scripts'
import { useUiStore } from '@/stores/ui'
import { EDITOR_FONTS, previewTheme, restoreAppearance } from '@/services/appearance'
import { LANGUAGE_PREFERENCES, type LanguagePreference } from '@shared/i18n'
import { pickStreamSettings, type StreamSettings } from '@shared/stream'
import { DEFAULT_ADB_CONFIG, parseAdbConfig, toAdbForm, type AdbForm } from '@shared/adb'
import { CLOSE_ACTIONS, DEFAULT_TRAY_PREFS, type CloseAction } from '@shared/tray'
import { MAX_CONCURRENT_TASK_RUNS, TASK_CONCURRENCY_RANGE, type TaskConfigResult } from '@shared/types'
import { toAiForm, toAiInput, type AiConfigView, type AiForm } from '@shared/ai'
import { emptyUpdateStatus, type UpdateStatus } from '@shared/update'
import AdbSettings from '@/components/AdbSettings.vue'
import ModelSettings from '@/components/ModelSettings.vue'
import StreamParamsForm from '@/components/StreamParamsForm.vue'

type TabId = 'general' | 'stream' | 'adb' | 'model' | 'automation' | 'network' | 'storage' | 'about'
const TAB_IDS: TabId[] = ['general', 'stream', 'adb', 'model', 'automation', 'network', 'storage', 'about']

const { t } = useI18n()
const ui = useUiStore()
const store = useSettingsStore()

const tab = ref<TabId>('general')
const draft = ref<AppSettings>({ ...store.settings })

// the adb settings live in the main process (it needs them before any window exists), so they are loaded
// when the dialog opens and sent back on save
const adbForm = ref<AdbForm>(toAdbForm(DEFAULT_ADB_CONFIG))
let adbLoaded = JSON.stringify(adbForm.value)

async function loadAdb(): Promise<void> {
  try {
    adbForm.value = toAdbForm((await window.scrctl.adb.get()).config)
  } catch {
    adbForm.value = toAdbForm(DEFAULT_ADB_CONFIG)
  }
  adbLoaded = JSON.stringify(adbForm.value)
}

// the model of the script assistant is kept in the main process too (the key never reaches the page)
const aiView = ref<AiConfigView | null>(null)
const aiForm = ref<AiForm>(toAiForm())
let aiLoaded = JSON.stringify(aiForm.value)

// how many devices a task runs on at once; the task engine in the main process keeps it
const taskRange = TASK_CONCURRENCY_RANGE
const taskConcurrency = ref<number>(MAX_CONCURRENT_TASK_RUNS)
let taskConcurrencyLoaded = MAX_CONCURRENT_TASK_RUNS

async function loadTaskConfig(): Promise<void> {
  try {
    taskConcurrency.value = (await window.scrctl.tasks.getConfig()).maxConcurrent
  } catch {
    // keep the value shown before
  }
  taskConcurrencyLoaded = taskConcurrency.value
}

// close-to-tray preference lives in the main process (the window close handler reads it there)
const closeAction = ref<CloseAction>(DEFAULT_TRAY_PREFS.closeAction)
let closeActionLoaded: CloseAction = DEFAULT_TRAY_PREFS.closeAction

async function loadTray(): Promise<void> {
  try {
    closeAction.value = (await window.scrctl.tray.get()).closeAction
  } catch {
    closeAction.value = DEFAULT_TRAY_PREFS.closeAction
  }
  closeActionLoaded = closeAction.value
}

const companionForm = ref({ enabled: true, port: 27183, hostOverride: '' })
let companionLoaded = JSON.stringify(companionForm.value)

async function loadCompanion(): Promise<void> {
  try {
    companionForm.value = { ...(await window.scrctl.companion.getConfig()) }
  } catch {
    companionForm.value = { enabled: true, port: 27183, hostOverride: '' }
  }
  companionLoaded = JSON.stringify(companionForm.value)
}

const isMac = window.scrctl.platform === 'darwin'
const updateStatus = ref<UpdateStatus>(emptyUpdateStatus('…', false))
const updateBusy = computed(
  () => updateStatus.value.state === 'checking' || updateStatus.value.state === 'downloading'
)

async function loadUpdateStatus(): Promise<void> {
  try {
    updateStatus.value = await window.scrctl.update.getStatus()
  } catch {
    // keep the last value
  }
}

const updateStatusText = computed(() => {
  const s = updateStatus.value
  switch (s.state) {
    case 'checking':
      return t('settings.updateChecking')
    case 'available':
      return t('settings.updateAvailable', { version: s.version ?? '' })
    case 'downloading':
      return t('settings.updateDownloading', { percent: s.percent ?? 0 })
    case 'downloaded':
      return t('settings.updateDownloaded')
    case 'upToDate':
      return t('settings.updateUpToDate')
    case 'error':
      return t('settings.updateError', { message: s.message ?? '' })
    case 'unsupported':
      return s.message || t('settings.updateDevOnly')
    default:
      return ''
  }
})

async function checkUpdate(): Promise<void> {
  if (updateBusy.value) return
  try {
    updateStatus.value = await window.scrctl.update.check(false)
  } catch (error) {
    updateStatus.value = {
      ...updateStatus.value,
      state: 'error',
      message: error instanceof Error ? error.message : String(error)
    }
  }
}

async function installOrOpenUpdate(): Promise<void> {
  if (updateBusy.value) return
  try {
    if (updateStatus.value.canInstall) {
      updateStatus.value = await window.scrctl.update.download()
    } else {
      await window.scrctl.update.openDownload()
    }
  } catch (error) {
    updateStatus.value = {
      ...updateStatus.value,
      state: 'error',
      message: error instanceof Error ? error.message : String(error)
    }
  }
}

const closeActionOptions = computed<{ id: CloseAction; label: string }[]>(() =>
  CLOSE_ACTIONS.map((id) => ({
    id,
    label:
      id === 'ask'
        ? t('settings.closeActionAsk')
        : id === 'tray'
          ? t('settings.closeActionTray')
          : t('settings.closeActionQuit')
  }))
)

function taskConcurrencyValid(): boolean {
  const value = Number(taskConcurrency.value)
  return Number.isInteger(value) && value >= taskRange.min && value <= taskRange.max
}

async function loadAi(): Promise<void> {
  try {
    aiView.value = await window.scrctl.ai.getConfig()
  } catch {
    aiView.value = null
  }
  aiForm.value = toAiForm(aiView.value)
  aiLoaded = JSON.stringify(aiForm.value)
}

const tabs = computed<{ id: TabId; icon: string; label: string }[]>(() => [
  { id: 'general', icon: 'settings', label: t('settings.tabs.general') },
  { id: 'stream', icon: 'cast', label: t('settings.tabs.stream') },
  { id: 'adb', icon: 'cable', label: t('settings.tabs.adb') },
  { id: 'model', icon: 'auto_awesome', label: t('settings.tabs.model') },
  { id: 'automation', icon: 'security', label: t('settings.tabs.automation') },
  { id: 'network', icon: 'hub', label: t('settings.tabs.network') },
  { id: 'storage', icon: 'database', label: t('settings.tabs.storage') },
  { id: 'about', icon: 'info', label: t('settings.tabs.about') }
])

// the language names are shown in their own language, so that they can be found when the UI is in a language you cannot read
const languages = computed<{ id: LanguagePreference; label: string }[]>(() =>
  LANGUAGE_PREFERENCES.map((id) => ({
    id,
    label: id === 'system' ? t('settings.languageSystem') : id === 'zh-CN' ? '简体中文' : 'English'
  }))
)

const themes = computed<{ id: ThemeMode; name: string; icon: string; desc: string }[]>(() => [
  { id: 'dark', name: t('settings.themeDark'), icon: 'dark_mode', desc: t('settings.themeDarkDesc') },
  { id: 'light', name: t('settings.themeLight'), icon: 'light_mode', desc: t('settings.themeLightDesc') },
  { id: 'system', name: t('settings.themeSystem'), icon: 'contrast', desc: t('settings.themeSystemDesc') }
])

const uiFonts = computed<{ id: AppSettings['uiFont']; label: string }[]>(() => [
  { id: 'default', label: t('settings.uiFontDefault') },
  { id: 'system', label: t('settings.fontSystem') }
])

const editorFonts = computed<{ id: AppSettings['editorFont']; label: string }[]>(() => [
  { id: 'mono', label: t('settings.editorFontMono') },
  { id: 'system', label: t('settings.editorFontSystem') }
])

// the script library workspace lives in the main process: `savedWorkspace` is what is in force, `workspace` the edited choice
const savedWorkspace = ref<string | null>(null)
const workspace = ref<string | null>(null)

async function loadWorkspace(): Promise<void> {
  try {
    savedWorkspace.value = await window.scrctl.scripts.workspace()
  } catch {
    savedWorkspace.value = null
  }
  workspace.value = savedWorkspace.value
}

async function chooseWorkspace(): Promise<void> {
  try {
    const picked = await window.scrctl.scripts.pickWorkspace()
    if (picked) workspace.value = picked
  } catch (error) {
    ui.notify(scriptError(error), 'error')
  }
}

// each time the dialog opens, edit a fresh copy of the saved settings
watch(
  () => ui.settingsOpen,
  (open) => {
    if (open) {
      draft.value = { ...store.settings }
      const wanted = ui.settingsTab as TabId | null
      tab.value = wanted && TAB_IDS.includes(wanted) ? wanted : 'general'
      ui.settingsTab = null
      void loadWorkspace()
      void loadAdb()
      void loadAi()
      void loadTaskConfig()
      void loadTray()
      void loadCompanion()
      void loadUpdateStatus()
    }
  }
)

// the theme is painted at once so it can be judged, and thrown away unless the dialog is saved
watch(
  () => draft.value.theme,
  (theme) => {
    if (ui.settingsOpen) previewTheme(theme)
  }
)

// the stream defaults are edited with the same form as the parameters of a single device
const streamDraft = computed<StreamSettings>({
  get: () => pickStreamSettings(draft.value),
  set: (value) => {
    draft.value = { ...draft.value, ...value }
  }
})

function close(): void {
  restoreAppearance()
  ui.settingsOpen = false
}

async function save(): Promise<void> {
  // checked first, so that nothing is saved when this value is wrong
  if (!taskConcurrencyValid()) {
    tab.value = 'automation'
    ui.notify(t('settings.taskConcurrencyInvalid', { min: taskRange.min, max: taskRange.max }), 'error')
    return
  }
  if (workspace.value && workspace.value !== savedWorkspace.value) {
    try {
      await window.scrctl.scripts.setWorkspace(workspace.value)
    } catch (error) {
      ui.notify(scriptError(error), 'error')
      return
    }
  }
  if (JSON.stringify(adbForm.value) !== adbLoaded) {
    const parsed = parseAdbConfig(adbForm.value)
    if ('error' in parsed) {
      tab.value = 'adb'
      ui.notify(t(`settings.adb.errors.${parsed.error}`), 'error')
      return
    }
    let result: Awaited<ReturnType<typeof window.scrctl.adb.set>> | null = null
    try {
      result = await window.scrctl.adb.set(parsed.config)
    } catch {
      result = null
    }
    if (!result?.ok) {
      tab.value = 'adb'
      ui.notify(result ? t(`settings.adb.errors.${result.error}`) : t('settings.adb.restartFailed'), 'error')
      return
    }
    adbLoaded = JSON.stringify(adbForm.value)
  }
  if (JSON.stringify(aiForm.value) !== aiLoaded) {
    try {
      await window.scrctl.ai.setConfig(toAiInput(aiForm.value))
    } catch (error) {
      tab.value = 'model'
      ui.notify(scriptError(error), 'error')
      return
    }
  }
  if (Number(taskConcurrency.value) !== taskConcurrencyLoaded) {
    let result: TaskConfigResult | null = null
    try {
      result = await window.scrctl.tasks.setConfig({ maxConcurrent: Number(taskConcurrency.value) })
    } catch {
      result = null
    }
    if (!result?.ok) {
      tab.value = 'automation'
      ui.notify(t('settings.taskConcurrencyInvalid', { min: taskRange.min, max: taskRange.max }), 'error')
      return
    }
    taskConcurrencyLoaded = result.config.maxConcurrent
  }
  if (closeAction.value !== closeActionLoaded) {
    try {
      const saved = await window.scrctl.tray.set({ closeAction: closeAction.value })
      closeActionLoaded = saved.closeAction
      closeAction.value = saved.closeAction
    } catch (error) {
      tab.value = 'general'
      ui.notify(scriptError(error), 'error')
      return
    }
  }
  if (JSON.stringify(companionForm.value) !== companionLoaded) {
    try {
      const saved = await window.scrctl.companion.setConfig({ ...companionForm.value })
      companionForm.value = { ...saved }
      companionLoaded = JSON.stringify(companionForm.value)
    } catch (error) {
      tab.value = 'network'
      ui.notify(scriptError(error), 'error')
      return
    }
  }
  store.save(draft.value)
  ui.settingsOpen = false
  ui.notify(t('settings.saved'), 'success')
}

function reset(): void {
  draft.value = { ...DEFAULT_SETTINGS }
  closeAction.value = DEFAULT_TRAY_PREFS.closeAction
}

function exportJson(): void {
  const adb = parseAdbConfig(adbForm.value)
  const exported = { ...draft.value, adb: 'config' in adb ? adb.config : adbForm.value }
  const blob = new Blob([JSON.stringify(exported, null, 2)], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = 'scrctl-config.json'
  a.click()
  URL.revokeObjectURL(url)
}

function onKeydown(e: KeyboardEvent): void {
  if (e.key === 'Escape' && ui.settingsOpen && !ui.prompt) close()
}

let stopUpdateWatch: (() => void) | undefined

onMounted(() => {
  window.addEventListener('keydown', onKeydown)
  stopUpdateWatch = window.scrctl.update.onChange((next) => {
    updateStatus.value = next
  })
  void loadUpdateStatus()
})
onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeydown)
  stopUpdateWatch?.()
})
</script>

<template>
  <div
    v-if="ui.settingsOpen"
    class="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-md"
    @click.self="close"
  >
    <div
      class="relative flex h-[640px] max-h-[92vh] w-[95vw] max-w-3xl flex-col overflow-hidden rounded-xl border border-white/10 bg-[#0f1422] shadow-2xl [&_.material-symbols-outlined]:shrink-0 [&_.material-symbols-outlined]:whitespace-nowrap [&_button]:whitespace-nowrap"
    >
      <!-- header -->
      <div class="flex shrink-0 items-center justify-between border-b border-white/10 bg-[#131929] px-6 py-4">
        <div class="flex items-center gap-3">
          <div class="flex h-8 w-8 items-center justify-center rounded-lg border border-primary/30 bg-primary/20 text-primary">
            <span class="material-symbols-outlined text-lg">tune</span>
          </div>
          <div>
            <div class="flex items-center gap-2">
              <h3 class="text-sm font-bold tracking-wide text-white">{{ t('settings.title') }}</h3>
              <span class="font-mono text-[11px] text-slate-400">/ Preferences</span>
            </div>
            <p class="mt-0.5 text-[11px] text-slate-400">{{ t('settings.subtitle') }}</p>
          </div>
        </div>
        <div class="flex items-center gap-2">
          <button
            class="flex items-center gap-1 rounded border border-white/10 px-2.5 py-1 text-xs text-slate-400 transition-colors hover:bg-white/5 hover:text-white"
            @click="reset"
          >
            <span class="material-symbols-outlined text-sm">restart_alt</span>{{ t('settings.reset') }}
          </button>
          <button
            class="flex h-7 w-7 items-center justify-center rounded-md text-slate-400 transition-colors hover:bg-white/10 hover:text-white"
            :title="t('common.close')"
            @click="close"
          >
            <span class="material-symbols-outlined text-lg">close</span>
          </button>
        </div>
      </div>

      <div class="flex min-h-0 flex-1 overflow-hidden">
        <!-- tabs -->
        <div class="flex w-48 shrink-0 flex-col gap-1 border-r border-white/5 bg-[#0c101c] p-3">
          <button
            v-for="tb in tabs"
            :key="tb.id"
            class="flex items-center gap-2.5 rounded-lg px-3 py-2 text-left text-xs transition-colors"
            :class="
              tab === tb.id
                ? 'bg-primary font-bold text-white shadow-sm shadow-primary/30'
                : 'font-medium text-slate-400 hover:bg-white/5 hover:text-white'
            "
            @click="tab = tb.id"
          >
            <span class="material-symbols-outlined text-base">{{ tb.icon }}</span>{{ tb.label }}
          </button>
        </div>

        <!-- content -->
        <div class="custom-scrollbar flex-1 space-y-6 overflow-y-auto p-6">
          <template v-if="tab === 'general'">
            <div class="flex items-center justify-between border-b border-white/5 pb-3">
              <div class="space-y-0.5">
                <h4 class="text-xs font-bold tracking-wider text-white uppercase">{{ t('settings.languageSection') }}</h4>
                <p class="text-xs text-slate-400">{{ t('settings.languageDesc') }}</p>
              </div>
            </div>

            <div class="space-y-1.5 rounded-lg border border-white/10 bg-white/5 p-3">
              <label class="flex items-center gap-1.5 text-xs font-bold text-slate-300">
                <span class="material-symbols-outlined text-sm text-primary">language</span>{{ t('settings.language') }}
              </label>
              <select
                v-model="draft.language"
                class="w-full rounded border border-white/10 bg-[#131929] px-2.5 py-1.5 text-xs text-white outline-none focus:border-primary"
              >
                <option v-for="l in languages" :key="l.id" :value="l.id">{{ l.label }}</option>
              </select>
            </div>

            <div class="flex items-center justify-between border-b border-white/5 pb-3">
              <div class="space-y-0.5">
                <h4 class="text-xs font-bold tracking-wider text-white uppercase">{{ t('settings.appearance') }}</h4>
                <p class="text-xs text-slate-400">{{ t('settings.appearanceDesc') }}</p>
              </div>
            </div>

            <div class="space-y-2">
              <label class="flex items-center gap-1.5 text-xs font-bold text-slate-300">
                <span class="material-symbols-outlined text-sm text-primary">palette</span>{{ t('settings.theme') }}
              </label>
              <div class="grid grid-cols-3 gap-3">
                <button
                  v-for="th in themes"
                  :key="th.id"
                  type="button"
                  class="flex cursor-pointer flex-col gap-2 rounded-lg border-2 p-3 text-left whitespace-normal! transition-colors"
                  :class="
                    draft.theme === th.id
                      ? 'border-primary bg-primary/10'
                      : 'border-white/10 bg-white/5 hover:border-white/20'
                  "
                  @click="draft.theme = th.id"
                >
                  <div class="flex items-center gap-2">
                    <span
                      class="material-symbols-outlined text-base"
                      :class="draft.theme === th.id ? 'text-primary' : 'text-slate-400'"
                      >{{ th.icon }}</span
                    >
                    <span class="text-xs font-bold" :class="draft.theme === th.id ? 'text-white' : 'text-slate-200'">
                      {{ th.name }}
                    </span>
                  </div>
                  <p class="text-[11px] leading-relaxed text-slate-400">{{ th.desc }}</p>
                </button>
              </div>
            </div>

            <div class="grid grid-cols-2 gap-3">
              <div class="space-y-1.5 rounded-lg border border-white/10 bg-white/5 p-3">
                <label class="text-xs font-bold text-slate-300">{{ t('settings.uiZoom') }}</label>
                <select
                  v-model.number="draft.uiZoom"
                  class="w-full rounded border border-white/10 bg-[#131929] px-2.5 py-1.5 text-xs text-white outline-none focus:border-primary"
                >
                  <option v-for="z in UI_ZOOM_OPTIONS" :key="z" :value="z">{{ Math.round(z * 100) }}%</option>
                </select>
              </div>
              <div class="space-y-1.5 rounded-lg border border-white/10 bg-white/5 p-3">
                <label class="text-xs font-bold text-slate-300">{{ t('settings.uiFont') }}</label>
                <select
                  v-model="draft.uiFont"
                  class="w-full rounded border border-white/10 bg-[#131929] px-2.5 py-1.5 text-xs text-white outline-none focus:border-primary"
                >
                  <option v-for="f in uiFonts" :key="f.id" :value="f.id">{{ f.label }}</option>
                </select>
              </div>
            </div>

            <div class="space-y-3">
              <label class="flex items-center gap-1.5 text-xs font-bold text-slate-300">
                <span class="material-symbols-outlined text-sm text-primary">code</span>{{ t('settings.editorFontTitle') }}
              </label>
              <div class="grid grid-cols-2 gap-3">
                <div class="space-y-1.5 rounded-lg border border-white/10 bg-white/5 p-3">
                  <span class="text-[11px] text-slate-400">{{ t('settings.fontFamily') }}</span>
                  <select
                    v-model="draft.editorFont"
                    class="w-full rounded border border-white/10 bg-[#131929] px-2.5 py-1.5 text-xs text-white outline-none focus:border-primary"
                  >
                    <option v-for="f in editorFonts" :key="f.id" :value="f.id">{{ f.label }}</option>
                  </select>
                </div>
                <div class="space-y-1.5 rounded-lg border border-white/10 bg-white/5 p-3">
                  <div class="flex items-center justify-between">
                    <span class="text-[11px] text-slate-400">{{ t('settings.fontSize') }}</span>
                    <span class="rounded border border-primary/20 bg-primary/10 px-2 py-0.5 font-mono text-xs font-bold text-primary">
                      {{ draft.editorFontSize }} px
                    </span>
                  </div>
                  <input
                    v-model.number="draft.editorFontSize"
                    type="range"
                    :min="EDITOR_FONT_SIZE_RANGE.min"
                    :max="EDITOR_FONT_SIZE_RANGE.max"
                    step="1"
                    class="h-1.5 w-full cursor-pointer appearance-none rounded-lg bg-slate-800 accent-primary"
                  />
                </div>
              </div>
              <div
                class="rounded-lg border border-white/10 bg-[#080B14] px-4 py-3 leading-relaxed text-slate-200"
                :style="{ fontFamily: EDITOR_FONTS[draft.editorFont], fontSize: draft.editorFontSize + 'px' }"
              >
                <div><span class="text-blue-400">function</span> <span class="text-slate-100">tap</span>(x, y) {</div>
                <div>&nbsp;&nbsp;<span class="text-emerald-400">'hello'</span>; <span class="text-amber-300">420</span>; <span class="text-slate-500">// {{ t('settings.preview') }}</span></div>
                <div>}</div>
              </div>
            </div>

            <div class="space-y-1 text-[11px] text-slate-500">
              <p>{{ t('settings.appearanceNote') }}</p>
            </div>

            <div class="flex items-center justify-between border-b border-white/5 pb-3">
              <div class="space-y-0.5">
                <h4 class="text-xs font-bold tracking-wider text-white uppercase">{{ t('settings.traySection') }}</h4>
                <p class="text-xs text-slate-400">{{ t('settings.traySectionDesc') }}</p>
              </div>
            </div>

            <div class="space-y-1.5 rounded-lg border border-white/10 bg-white/5 p-3">
              <label class="flex items-center gap-1.5 text-xs font-bold text-slate-300">
                <span class="material-symbols-outlined text-sm text-primary">picture_in_picture_alt</span>
                {{ t('settings.closeAction') }}
              </label>
              <select
                v-model="closeAction"
                class="w-full rounded border border-white/10 bg-[#131929] px-2.5 py-1.5 text-xs text-white outline-none focus:border-primary"
              >
                <option v-for="opt in closeActionOptions" :key="opt.id" :value="opt.id">{{ opt.label }}</option>
              </select>
            </div>
          </template>

          <template v-else-if="tab === 'about'">
            <div class="flex items-center justify-between border-b border-white/5 pb-3">
              <div class="space-y-0.5">
                <h4 class="text-xs font-bold tracking-wider text-white uppercase">{{ t('settings.aboutSection') }}</h4>
                <p class="text-xs text-slate-400">{{ t('settings.aboutSectionDesc') }}</p>
              </div>
            </div>

            <div class="space-y-3 rounded-lg border border-white/10 bg-white/5 p-3">
              <div class="flex items-center justify-between gap-3">
                <div class="space-y-0.5">
                  <p class="text-xs font-bold text-slate-300">{{ t('settings.aboutVersion') }}</p>
                  <p class="font-mono text-sm text-white">{{ updateStatus.currentVersion }}</p>
                </div>
                <div class="flex shrink-0 items-center gap-2">
                  <button
                    type="button"
                    class="rounded border border-white/15 bg-white/5 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-white/10 disabled:opacity-50"
                    :disabled="updateBusy"
                    @click="checkUpdate"
                  >
                    {{ updateBusy && updateStatus.state === 'checking' ? t('settings.updateChecking') : t('settings.updateCheck') }}
                  </button>
                  <button
                    v-if="updateStatus.state === 'available' || updateStatus.state === 'downloaded'"
                    type="button"
                    class="rounded border border-primary/40 bg-primary/20 px-3 py-1.5 text-xs font-medium text-blue-200 hover:bg-primary/30 disabled:opacity-50"
                    :disabled="updateBusy"
                    @click="installOrOpenUpdate"
                  >
                    {{
                      updateStatus.canInstall
                        ? t('settings.updateDownloadInstall')
                        : t('settings.updateOpenDownload')
                    }}
                  </button>
                </div>
              </div>
              <p v-if="updateStatusText" class="text-[11px] text-slate-400">{{ updateStatusText }}</p>
              <p v-if="isMac && updateStatus.state === 'available'" class="text-[11px] text-slate-500">
                {{ t('settings.updateMacHint') }}
              </p>
            </div>
          </template>

          <template v-else-if="tab === 'stream'">
            <div class="flex items-center justify-between border-b border-white/5 pb-3">
              <div class="space-y-0.5">
                <h4 class="flex items-center gap-2 text-xs font-bold tracking-wider text-white uppercase">
                  {{ t('settings.streamTitle') }}
                  <span class="rounded border border-primary/30 bg-primary/20 px-2 py-0.5 text-[10px] font-normal text-blue-300">
                    {{ t('settings.streamBadge') }}
                  </span>
                </h4>
                <p class="text-xs text-slate-400">{{ t('settings.streamDesc') }}</p>
              </div>
              <label
                class="flex cursor-pointer items-center gap-2"
                :title="t('settings.autoThrottleTitle')"
              >
                <span class="text-xs text-slate-300">{{ t('settings.autoThrottle') }}</span>
                <input
                  v-model="draft.autoThrottle"
                  type="checkbox"
                  class="h-4 w-4 rounded border-white/20 bg-white/10 accent-primary"
                />
              </label>
            </div>

            <StreamParamsForm v-model="streamDraft" />

            <!-- client options, the same for every device -->
            <div class="space-y-3">
              <label class="flex items-center gap-1.5 text-xs font-bold text-slate-300">
                <span class="material-symbols-outlined text-sm text-primary">desktop_windows</span>{{ t('settings.clientOptions') }}
              </label>
              <div class="grid grid-cols-2 gap-3">
                <label class="flex cursor-pointer items-start gap-2.5 rounded-lg border border-white/10 bg-white/5 p-3">
                  <input v-model="draft.hardwareDecode" type="checkbox" class="mt-0.5 h-4 w-4 rounded border-white/20 bg-white/10 accent-primary" />
                  <span class="space-y-0.5 whitespace-normal!">
                    <span class="block text-xs font-bold text-slate-200">{{ t('settings.hardwareDecode') }}</span>
                    <span class="block text-[11px] text-slate-500">{{ t('settings.hardwareDecodeDesc') }}</span>
                  </span>
                </label>
                <label class="flex cursor-pointer items-start gap-2.5 rounded-lg border border-white/10 bg-white/5 p-3">
                  <input v-model="draft.showFps" type="checkbox" class="mt-0.5 h-4 w-4 rounded border-white/20 bg-white/10 accent-primary" />
                  <span class="space-y-0.5 whitespace-normal!">
                    <span class="block text-xs font-bold text-slate-200">{{ t('settings.showFps') }}</span>
                    <span class="block text-[11px] text-slate-500">{{ t('settings.showFpsDesc') }}</span>
                  </span>
                </label>
              </div>
            </div>

            <div class="space-y-1 text-[11px] text-slate-500">
              <p>{{ t('settings.streamNote3') }}</p>
            </div>
          </template>

          <template v-else-if="tab === 'storage'">
            <div class="flex items-center justify-between border-b border-white/5 pb-3">
              <div class="space-y-0.5">
                <h4 class="text-xs font-bold tracking-wider text-white uppercase">{{ t('settings.workspaceSection') }}</h4>
                <p class="text-xs text-slate-400">{{ t('settings.workspaceDesc') }}</p>
              </div>
            </div>

            <div class="space-y-1.5 rounded-lg border border-white/10 bg-white/5 p-3">
              <label class="flex items-center gap-1.5 text-xs font-bold text-slate-300">
                <span class="material-symbols-outlined text-sm text-primary">folder_open</span>{{ t('settings.workspacePath') }}
              </label>
              <div class="flex items-center gap-2">
                <div
                  class="min-w-0 flex-1 truncate rounded border border-white/10 bg-[#131929] px-2.5 py-1.5 font-mono text-xs"
                  :class="workspace ? 'text-white' : 'text-slate-500'"
                  :title="workspace ?? ''"
                >
                  {{ workspace ?? t('settings.workspaceNone') }}
                </div>
                <button
                  type="button"
                  class="flex shrink-0 items-center gap-1 rounded border border-white/10 px-3 py-1.5 text-xs text-slate-200 transition-colors hover:bg-white/10"
                  @click="chooseWorkspace"
                >
                  <span class="material-symbols-outlined text-sm">folder</span>{{ t('settings.workspaceChoose') }}
                </button>
              </div>
            </div>

            <div class="space-y-1 text-[11px] text-slate-500">
              <p>{{ t('settings.workspaceNote') }}</p>
            </div>
          </template>

          <AdbSettings v-else-if="tab === 'adb'" v-model="adbForm" />

          <ModelSettings v-else-if="tab === 'model'" v-model="aiForm" :view="aiView" />

          <template v-else-if="tab === 'automation'">
            <div class="space-y-1.5 rounded-lg border border-white/10 bg-white/5 p-3">
              <label class="flex items-center gap-1.5 text-xs font-bold text-slate-300">
                <span class="material-symbols-outlined text-sm text-primary">layers</span>{{ t('settings.taskConcurrency') }}
              </label>
              <div class="flex items-center gap-3">
                <input
                  v-model.number="taskConcurrency"
                  type="number"
                  step="1"
                  :min="taskRange.min"
                  :max="taskRange.max"
                  class="w-24 rounded border border-white/10 bg-[#131929] px-2.5 py-1.5 font-mono text-xs text-white outline-none focus:ring-1 focus:ring-primary"
                />
                <span class="text-xs text-slate-400">{{ t('settings.taskConcurrencyUnit') }}</span>
              </div>
            </div>

            <div class="space-y-1 text-[11px] text-slate-500">
              <p>{{ t('settings.taskConcurrencyNote', { min: taskRange.min, max: taskRange.max }) }}</p>
            </div>
          </template>

          <template v-else-if="tab === 'network'">
            <div class="space-y-3 rounded-lg border border-white/10 bg-white/5 p-3">
              <label class="flex items-center gap-2 text-xs font-bold text-slate-200">
                <input v-model="companionForm.enabled" type="checkbox" class="rounded border-white/20" />
                {{ t('settings.companionEnabled') }}
              </label>
              <p class="text-[11px] text-slate-500">{{ t('settings.companionDesc') }}</p>
              <label class="block space-y-1 text-xs text-slate-300">
                <span>{{ t('settings.companionPort') }}</span>
                <input
                  v-model.number="companionForm.port"
                  type="number"
                  min="1"
                  max="65535"
                  class="w-full rounded border border-white/10 bg-[#131929] px-2.5 py-1.5 font-mono text-xs text-white outline-none focus:ring-1 focus:ring-primary"
                />
              </label>
              <label class="block space-y-1 text-xs text-slate-300">
                <span>{{ t('settings.companionHost') }}</span>
                <input
                  v-model="companionForm.hostOverride"
                  type="text"
                  :placeholder="t('settings.companionHostPlaceholder')"
                  class="w-full rounded border border-white/10 bg-[#131929] px-2.5 py-1.5 font-mono text-xs text-white outline-none focus:ring-1 focus:ring-primary"
                />
              </label>
            </div>
          </template>

          <div
            v-else
            class="flex h-full min-h-60 flex-col items-center justify-center gap-2 text-slate-600"
          >
            <span class="material-symbols-outlined text-4xl">construction</span>
            <span class="text-xs">{{ t('settings.notImplemented', { name: tabs.find((tb) => tb.id === tab)?.label ?? '' }) }}</span>
          </div>
        </div>
      </div>

      <!-- footer -->
      <div class="flex shrink-0 items-center justify-between border-t border-white/10 bg-[#131929] px-6 py-3">
        <button
          class="flex items-center gap-1.5 rounded-lg border border-white/10 px-3 py-1.5 text-xs text-slate-300 transition-colors hover:bg-white/5 hover:text-white"
          @click="exportJson"
        >
          <span class="material-symbols-outlined text-sm">file_download</span>{{ t('settings.exportJson') }}
        </button>
        <div class="flex items-center gap-3">
          <button
            class="rounded-lg px-4 py-1.5 text-xs font-medium text-slate-400 transition-colors hover:bg-white/5 hover:text-white"
            @click="close"
          >
            {{ t('common.cancel') }}
          </button>
          <button
            class="flex shrink-0 items-center gap-1.5 rounded-lg bg-primary px-5 py-1.5 text-xs font-bold text-white shadow-lg shadow-primary/30 transition-all hover:bg-blue-700"
            @click="save"
          >
            <span class="material-symbols-outlined text-sm">check_circle</span>{{ t('common.save') }}
          </button>
        </div>
      </div>
    </div>
  </div>
</template>
