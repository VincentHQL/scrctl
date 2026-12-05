<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import ActivityBar from '@/components/studio/ActivityBar.vue'
import SplitHandle from '@/components/studio/SplitHandle.vue'
import AiAssistantPanel from '@/components/studio/AiAssistantPanel.vue'
import Breadcrumbs from '@/components/studio/Breadcrumbs.vue'
import CodeEditor from '@/components/studio/CodeEditor.vue'
import ConsolePanel from '@/components/studio/ConsolePanel.vue'
import ImagePreview from '@/components/studio/ImagePreview.vue'
import DiffReview from '@/components/studio/DiffReview.vue'
import DocsPanel from '@/components/studio/DocsPanel.vue'
import EditorTabs from '@/components/studio/EditorTabs.vue'
import ExplorerPanel from '@/components/studio/ExplorerPanel.vue'
import GraphicHelperPanel from '@/components/studio/GraphicHelperPanel.vue'
import SearchPanel from '@/components/studio/SearchPanel.vue'
import StudioStatusBar from '@/components/studio/StudioStatusBar.vue'
import StudioTitleBar from '@/components/studio/StudioTitleBar.vue'
import ProjectPicker from '@/components/studio/ProjectPicker.vue'
import WorkspacePrompt from '@/components/studio/WorkspacePrompt.vue'
import PromptDialog from '@/components/PromptDialog.vue'
import { useDevicesStore } from '@/stores/devices'
import { useAssistantStore } from '@/stores/assistant'
import { scriptError, useScriptsStore } from '@/stores/scripts'
import { useUiStore } from '@/stores/ui'

const { t } = useI18n()
const scripts = useScriptsStore()
const assistant = useAssistantStore()
/** the file change of the assistant that waits for a decision, shown over the editor */
const reviewing = computed(() => {
  const proposal = assistant.review?.proposal
  return proposal?.kind === 'write' ? proposal : null
})
// a conversation belongs to the project being edited: leaving it starts a new one
watch(
  () => scripts.stage,
  (stage) => {
    if (stage !== 'editing') assistant.reset()
  }
)
const devices = useDevicesStore()
const ui = useUiStore()

async function saveActive(): Promise<void> {
  try {
    await scripts.save()
  } catch (error) {
    ui.notify(scriptError(error), 'error')
  }
}

/** smallest size of a side panel and of the console */
const PANEL_MIN = { left: 160, right: 200, bottom: 96 }
/** the editor column keeps at least this much room when a panel grows */
const EDITOR_MIN = { width: 320, height: 160 }

/** the editor column and the editor itself, measured to know how far a panel may grow */
const column = ref<HTMLElement | null>(null)
const editorArea = ref<HTMLElement | null>(null)

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(value, Math.max(min, max)))
}

// a drag delta moves the edge between two areas, so the room taken from the editor is the same amount
function resizeLeft(delta: number): void {
  const room = column.value?.clientWidth ?? 0
  const max = scripts.layout.left + room - EDITOR_MIN.width
  scripts.layout.left = clamp(scripts.layout.left + delta, PANEL_MIN.left, max)
}

function resizeRight(delta: number): void {
  const room = column.value?.clientWidth ?? 0
  const max = scripts.layout.right + room - EDITOR_MIN.width
  scripts.layout.right = clamp(scripts.layout.right - delta, PANEL_MIN.right, max)
}

function resizeBottom(delta: number): void {
  const room = editorArea.value?.clientHeight ?? 0
  const max = scripts.layout.bottom + room - EDITOR_MIN.height
  scripts.layout.bottom = clamp(scripts.layout.bottom - delta, PANEL_MIN.bottom, max)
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
  assistant.init()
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
  assistant.dispose()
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
      <div v-if="scripts.showLeft" class="flex min-h-0 shrink-0" :style="{ width: scripts.layout.left + 'px' }">
        <ExplorerPanel v-if="scripts.activity === 'explorer'" />
        <SearchPanel v-else-if="scripts.activity === 'search'" />
        <GraphicHelperPanel v-else-if="scripts.activity === 'graphic'" />
        <DocsPanel v-else-if="scripts.activity === 'docs'" />
        <SplitHandle direction="x" @drag="resizeLeft" @reset="scripts.resetLayout('left')" />
      </div>
      <main ref="column" class="flex min-w-0 flex-1 flex-col">
        <EditorTabs />
        <Breadcrumbs />
        <div ref="editorArea" v-show="!scripts.bottomMaximized" class="relative min-h-0 flex-1">
          <DiffReview
            v-if="reviewing && assistant.review"
            :key="assistant.review.id"
            :proposal="reviewing"
            @accept="assistant.decide(assistant.review.id, true)"
            @reject="assistant.decide(assistant.review.id, false)"
          />
          <ImagePreview
            v-if="scripts.activeTab?.kind === 'image'"
            :key="scripts.activeTab.id"
            :src="scripts.activeTab.content"
            :path="scripts.activeTab.path"
          />
          <CodeEditor
            v-else-if="scripts.activeTab"
            :key="scripts.activeTab.id"
            :path="scripts.activeTab.path"
            :initial="scripts.activeTab.content"
            :jump="scripts.jump"
            :tab-id="scripts.activeTab.id"
            :external="scripts.externalEdit"
            @change="scripts.updateContent"
            @selection="scripts.setSelection"
            @cursor="scripts.setCursor"
            @diagnostics="scripts.setProblems"
            @save="saveActive"
          />
          <div v-else class="flex h-full flex-col items-center justify-center gap-2 text-slate-500">
            <span class="material-symbols-outlined text-4xl text-slate-600">code</span>
            <p class="text-sm">{{ t('studio.openFromLeft') }}</p>
          </div>
        </div>
        <div
          v-if="scripts.showBottom"
          class="flex min-h-0 flex-col"
          :class="scripts.bottomMaximized ? 'flex-1' : 'shrink-0'"
          :style="scripts.bottomMaximized ? undefined : { height: scripts.layout.bottom + 'px' }"
        >
          <SplitHandle v-if="!scripts.bottomMaximized" direction="y" @drag="resizeBottom" @reset="scripts.resetLayout('bottom')" />
          <ConsolePanel />
        </div>
      </main>
      <div v-if="scripts.showRight" class="flex min-h-0 shrink-0" :style="{ width: scripts.layout.right + 'px' }">
        <SplitHandle direction="x" @drag="resizeRight" @reset="scripts.resetLayout('right')" />
        <AiAssistantPanel />
      </div>
    </div>
    <div v-else class="flex min-h-0 flex-1 items-center justify-center">
      <span class="material-symbols-outlined animate-spin text-2xl text-slate-600">progress_activity</span>
    </div>
    <StudioStatusBar v-if="scripts.stage === 'editing'" />
    <PromptDialog />
  </div>
</template>
