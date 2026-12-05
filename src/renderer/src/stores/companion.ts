import { defineStore } from 'pinia'
import { computed, ref } from 'vue'

/** Serials currently owned by a phone companion relay (exclusive; Desktop wall must yield). */
export const useCompanionStore = defineStore('companion', () => {
  const activeSerials = ref<string[]>([])
  const reclaiming = ref<Set<string>>(new Set())
  let started = false

  const controlled = computed(() => new Set(activeSerials.value))

  function isControlled(serial: string): boolean {
    return controlled.value.has(serial)
  }

  function isReclaiming(serial: string): boolean {
    return reclaiming.value.has(serial)
  }

  async function init(): Promise<void> {
    if (started) return
    started = true
    try {
      const status = await window.scrctl.companion.status()
      activeSerials.value = status.activeSerials ?? []
    } catch {
      activeSerials.value = []
    }
    window.scrctl.companion.onRelayChange((payload) => {
      activeSerials.value = payload.activeSerials ?? []
    })
  }

  /** Kick the phone and revoke its invite. Returns whether a session was dropped. */
  async function reclaim(serial: string): Promise<boolean> {
    if (reclaiming.value.has(serial)) return false
    reclaiming.value = new Set(reclaiming.value).add(serial)
    try {
      const dropped = await window.scrctl.companion.reclaim(serial)
      // Optimistic local update; relay-change event should confirm shortly.
      activeSerials.value = activeSerials.value.filter((s) => s !== serial)
      return dropped
    } finally {
      const next = new Set(reclaiming.value)
      next.delete(serial)
      reclaiming.value = next
    }
  }

  return { activeSerials, isControlled, isReclaiming, init, reclaim }
})
