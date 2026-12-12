import { defineStore } from 'pinia'
import { ref, watch } from 'vue'
import { useSelectionStore } from '@/stores/selection'

/**
 * Screen sync (group control): while on, input on the device being operated is replayed on
 * every selected device. The main process holds the target list, so pop-out windows can drive it.
 */
export const useSyncStore = defineStore('sync', () => {
  const selection = useSelectionStore()
  const enabled = ref(false)

  watch(
    [enabled, () => selection.list],
    () => {
      void window.scrctl.control.setGroupSync(enabled.value, selection.list)
    },
    { deep: true }
  )

  function toggle(): void {
    enabled.value = !enabled.value
  }

  return { enabled, toggle }
})
