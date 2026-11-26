import { defineStore } from 'pinia'
import { computed, ref } from 'vue'

export const useSelectionStore = defineStore('selection', () => {
  const serials = ref<Set<string>>(new Set())

  const count = computed(() => serials.value.size)
  const list = computed(() => [...serials.value])

  function has(serial: string): boolean {
    return serials.value.has(serial)
  }

  function toggle(serial: string): void {
    const next = new Set(serials.value)
    if (!next.delete(serial)) next.add(serial)
    serials.value = next
  }

  function set(items: string[]): void {
    serials.value = new Set(items)
  }

  function add(items: string[]): void {
    serials.value = new Set([...serials.value, ...items])
  }

  function clear(): void {
    serials.value = new Set()
  }

  return { serials, count, list, has, toggle, set, add, clear }
})
