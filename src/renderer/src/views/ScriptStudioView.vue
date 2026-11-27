<script setup lang="ts">
import { onMounted, onUnmounted } from 'vue'
import { useI18n } from 'vue-i18n'
import ActivityBar from '@/components/studio/ActivityBar.vue'
import AiAssistantPanel from '@/components/studio/AiAssistantPanel.vue'
import Breadcrumbs from '@/components/studio/Breadcrumbs.vue'
import CodeEditor from '@/components/studio/CodeEditor.vue'
import ConsolePanel from '@/components/studio/ConsolePanel.vue'
import DocsPanel from '@/components/studio/DocsPanel.vue'
import EditorTabs from '@/components/studio/EditorTabs.vue'
import ExplorerPanel from '@/components/studio/ExplorerPanel.vue'
import SearchPanel from '@/components/studio/SearchPanel.vue'
import StudioStatusBar from '@/components/studio/StudioStatusBar.vue'
import StudioTitleBar from '@/components/studio/StudioTitleBar.vue'
import ProjectPicker from '@/components/studio/ProjectPicker.vue'
import WorkspacePrompt from '@/components/studio/WorkspacePrompt.vue'
import PromptDialog from '@/components/PromptDialog.vue'
import { useDevicesStore } from '@/stores/devices'
import { scriptError, useScriptsStore } from '@/stores/scripts'
import { useUiStore } from '@/stores/ui'

const { t } = useI18n()
const scripts = useScriptsStore()
const devices = useDevicesStore()
const ui = useUiStore()

async function saveActive(): Promise<void> {
  try {
    await scripts.save()
  } catch (error) {
    ui.notify(scriptError(error), 'error')
  }
}

function onKeydown(event: KeyboardEvent): void {
  if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 's') {
    event.preventDefault()
    void saveActive()
  }
}

function onUnload(event: BeforeUnloadEvent): void {
  if (!scripts.hasUnsaved()) return
  event.preventDefault()
  event.returnValue = ''
}

onMounted(async () => {
  document.addEventListener('keydown', onKeydown)
  window.addEventListener('beforeunload', onUnload)
  await devices.init()
  const online = devices.list.find((device) => device.state === 'online')
  scripts.deviceSerial = online?.serial ?? devices.list[0]?.serial ?? null
  try {
    await scripts.init()
  } catch (error) {
    ui.notify(scriptError(error), 'error')
  }
})

onUnmounted(() => {
  document.removeEventListener('keydown', onKeydown)
  window.removeEventListener('beforeunload', onUnload)
  scripts.dispose()
})
</script>

<template>
  <div class="studio flex h-full flex-col bg-background-dark text-slate-200">
    <StudioTitleBar />
    <WorkspacePrompt v-if="scripts.stage === 'noWorkspace'" />
    <ProjectPicker v-else-if="scripts.stage === 'projects'" />
    <div v-else-if="scripts.stage === 'editing'" class="flex min-h-0 flex-1">
      <ActivityBar />
      <ExplorerPanel v-if="scripts.showLeft && scripts.activity === 'explorer'" />
      <SearchPanel v-else-if="scripts.showLeft && scripts.activity === 'search'" />
      <DocsPanel v-else-if="scripts.showLeft && scripts.activity === 'docs'" />
      <main class="flex min-w-0 flex-1 flex-col">
        <EditorTabs />
        <Breadcrumbs />
        <div v-show="!scripts.bottomMaximized" class="min-h-0 flex-1">
          <CodeEditor
            v-if="scripts.activeTab"
            :key="scripts.activeTab.id"
            :path="scripts.activeTab.path"
            :initial="scripts.activeTab.content"
            :jump="scripts.jump"
            @change="scripts.updateContent"
            @cursor="scripts.setCursor"
            @diagnostics="scripts.setProblems"
            @save="saveActive"
          />
          <div v-else class="flex h-full flex-col items-center justify-center gap-2 text-slate-500">
            <span class="material-symbols-outlined text-4xl text-slate-600">code</span>
            <p class="text-sm">{{ t('studio.openFromLeft') }}</p>
          </div>
        </div>
        <ConsolePanel v-if="scripts.showBottom" />
      </main>
      <AiAssistantPanel v-if="scripts.showRight" />
    </div>
    <div v-else class="flex min-h-0 flex-1 items-center justify-center">
      <span class="material-symbols-outlined animate-spin text-2xl text-slate-600">progress_activity</span>
    </div>
    <StudioStatusBar v-if="scripts.stage === 'editing'" />
    <PromptDialog />
  </div>
</template>
