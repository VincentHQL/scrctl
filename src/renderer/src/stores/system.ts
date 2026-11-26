import { defineStore } from 'pinia'
import { ref } from 'vue'
import type { SystemStats } from '@shared/types'

export const useSystemStore = defineStore('system', () => {
  const stats = ref<SystemStats>({ cpu: 0, memUsed: 0, memTotal: 0, netDown: 0, netUp: 0 })
  let started = false

  function init(): void {
    if (started) return
    started = true
    window.scrctl.system.onStats((s) => {
      stats.value = s
    })
  }

  return { stats, init }
})
