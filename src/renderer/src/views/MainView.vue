<script setup lang="ts">
import { onBeforeUnmount, onMounted } from 'vue'
import AddDeviceDialog from '@/components/AddDeviceDialog.vue'
import DeviceGrid from '@/components/DeviceGrid.vue'
import CompanionInviteDialog from '@/components/CompanionInviteDialog.vue'
import DeviceInfoDialog from '@/components/DeviceInfoDialog.vue'
import PromptDialog from '@/components/PromptDialog.vue'
import SettingsDialog from '@/components/SettingsDialog.vue'
import Sidebar from '@/components/Sidebar.vue'
import StatusBar from '@/components/StatusBar.vue'
import StreamSettingsDialog from '@/components/StreamSettingsDialog.vue'
import Toolbar from '@/components/Toolbar.vue'
import { useCompanionStore } from '@/stores/companion'
import { useDevicesStore } from '@/stores/devices'
import { useGroupsStore } from '@/stores/groups'
import { useSystemStore } from '@/stores/system'
import { startTaskGroupSync } from '@/services/taskGroups'
import { useTasksStore } from '@/stores/tasks'
import { useUiStore } from '@/stores/ui'

const ui = useUiStore()
// other windows (the script studio) send the user here to change the settings
const stopOpenSettings = window.scrctl.windows.onOpenSettings((tab) => {
  ui.settingsTab = tab
  ui.settingsOpen = true
})
onBeforeUnmount(stopOpenSettings)

const devices = useDevicesStore()
const groups = useGroupsStore()
const tasks = useTasksStore()
const system = useSystemStore()
const companion = useCompanionStore()

onMounted(async () => {
  system.init()
  await devices.init()
  void companion.init()
  if (window.scrctl.mock) groups.seedMock(devices.list)
  void tasks.init()
  // the task engine resolves group targets of scheduled runs with what this window reports
  startTaskGroupSync()
})
</script>

<template>
  <div class="flex h-full">
    <Sidebar />
    <main class="relative flex min-w-0 flex-1 flex-col overflow-hidden bg-background-dark">
      <Toolbar />
      <DeviceGrid />
      <StatusBar />
    </main>
    <AddDeviceDialog />
    <PromptDialog />
    <DeviceInfoDialog />
    <CompanionInviteDialog />
    <StreamSettingsDialog />
    <SettingsDialog />
  </div>
</template>
