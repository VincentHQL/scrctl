<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import TerminalPanel from '@/components/studio/TerminalPanel.vue'
import { useScriptsStore, type ConsoleTab, type LogLevel } from '@/stores/scripts'

const { t } = useI18n()
const scripts = useScriptsStore()
const body = ref<HTMLElement | null>(null)
const autoScroll = ref(true)
/** the shell is only started once the terminal tab has been shown, and then lives on while other tabs are shown */
const terminalOpened = ref(scripts.consoleTab === 'terminal')

const tabs = computed<{ id: ConsoleTab; label: string }[]>(() => [
  { id: 'problems', label: t('studio.console.problems') },
  { id: 'output', label: t('studio.console.output') },
  { id: 'debug', label: t('studio.console.debug') },
  { id: 'terminal', label: t('studio.console.terminal') }
])

const entries = computed(() => (scripts.consoleTab === 'output' ? scripts.output : scripts.logs))

function badge(level: LogLevel): string {
  if (level === 'SUCCESS') return 'bg-emerald-500/15 text-accent-success'
  if (level === 'WARNING') return 'bg-amber-500/15 text-amber-300'
  return 'bg-primary/20 text-blue-300'
}

function select(id: ConsoleTab): void {
  scripts.consoleTab = id
}

watch(
  () => scripts.consoleTab,
  (tab) => {
    if (tab === 'terminal') terminalOpened.value = true
  }
)

watch(
  () => [entries.value.length, scripts.problems.length, scripts.consoleTab],
  async () => {
    if (!autoScroll.value || scripts.consoleTab === 'terminal') return
    await nextTick()
    if (body.value) body.value.scrollTop = body.value.scrollHeight
  }
)
</script>

<template>
  <section
    class="flex shrink-0 flex-col border-t border-white/5 bg-[#080B14]"
    :class="scripts.bottomMaximized ? 'min-h-0 flex-1' : ''"
  >
    <div class="flex h-9 shrink-0 items-center justify-between gap-2 border-b border-white/5 px-3">
      <div class="custom-scrollbar flex h-full min-w-0 flex-1 items-center gap-1 overflow-x-auto text-xs">
        <button
          v-for="tab in tabs"
          :key="tab.id"
          class="flex h-full shrink-0 items-center gap-1.5 border-b-2 px-2 whitespace-nowrap"
          :class="
            scripts.consoleTab === tab.id
              ? 'border-primary font-bold text-white'
              : 'border-transparent text-slate-400 hover:text-slate-200'
          "
          @click="select(tab.id)"
        >
          {{ tab.label }}
          <span v-if="tab.id === 'problems'" class="rounded-full bg-white/10 px-1.5 text-[10px] text-slate-300">{{
            scripts.problems.length
          }}</span>
          <span v-if="tab.id === 'debug'" class="rounded bg-emerald-500/15 px-1.5 font-code text-[10px] text-accent-success">LIVE</span>
        </button>
      </div>
      <div class="flex shrink-0 items-center gap-2 text-slate-400">
        <label v-if="scripts.consoleTab !== 'terminal'" class="flex shrink-0 items-center gap-1.5 text-xs whitespace-nowrap" :title="t('studio.console.autoScroll')">
          <input v-model="autoScroll" class="h-3.5 w-3.5 rounded border-white/10 bg-white/5 text-primary focus:ring-0" type="checkbox" />
          <span class="hidden xl:inline">{{ t('studio.console.autoScroll') }}</span>
        </label>
        <button v-if="scripts.consoleTab !== 'terminal'" class="rounded p-1 hover:bg-white/10 hover:text-white" :title="t('studio.console.clear')" @click="scripts.clearLogs()">
          <span class="material-symbols-outlined text-[15px]">delete_sweep</span>
        </button>
        <button
          class="rounded p-1 hover:bg-white/10 hover:text-white"
          :title="scripts.bottomMaximized ? t('studio.console.restore') : t('studio.console.maximize')"
          @click="scripts.bottomMaximized = !scripts.bottomMaximized"
        >
          <span class="material-symbols-outlined text-[15px]">{{ scripts.bottomMaximized ? 'keyboard_arrow_down' : 'keyboard_arrow_up' }}</span>
        </button>
        <button class="rounded p-1 hover:bg-white/10 hover:text-white" :title="t('studio.console.closePanel')" @click="scripts.showBottom = false">
          <span class="material-symbols-outlined text-[15px]">close</span>
        </button>
      </div>
    </div>
    <TerminalPanel
      v-if="terminalOpened"
      v-show="scripts.consoleTab === 'terminal'"
      :active="scripts.consoleTab === 'terminal'"
      :class="scripts.bottomMaximized ? 'min-h-0 flex-1' : 'h-40'"
    />
    <div
      v-show="scripts.consoleTab !== 'terminal'"
      ref="body"
      class="custom-scrollbar overflow-y-auto px-4 py-2 font-code text-xs select-text"
      :class="scripts.bottomMaximized ? 'min-h-0 flex-1' : 'h-40'"
    >
      <template v-if="scripts.consoleTab === 'problems'">
        <button
          v-for="(problem, index) in scripts.problems"
          :key="index"
          class="flex w-full items-start gap-2 py-0.5 text-left hover:bg-white/5"
          @click="scripts.reveal({ line: problem.line, col: problem.col })"
        >
          <span class="shrink-0 text-slate-500">{{ problem.line }}:{{ problem.col }}</span>
          <span :class="problem.severity === 'warning' ? 'text-amber-300' : 'text-red-300'">{{ problem.message }}</span>
        </button>
        <p v-if="!scripts.problems.length" class="text-slate-600">{{ t('studio.console.noProblems') }}</p>
      </template>
      <template v-else>
        <div v-for="entry in entries" :key="entry.id" class="flex items-start gap-2 py-0.5">
          <span class="shrink-0 text-slate-500">{{ entry.time }}</span>
          <span class="shrink-0 rounded px-1.5" :class="badge(entry.level)">{{ entry.level }}</span>
          <span class="text-slate-200">{{ entry.message }}</span>
        </div>
        <p v-if="!entries.length" class="text-slate-600">{{ t('studio.console.noLogs') }}</p>
      </template>
    </div>
  </section>
</template>
