import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import { mockTaskNames } from './mock'

/**
 * Task state shown on the wall. The scheduling engine lives behind the task window; until it is
 * wired in, the store only carries what the UI needs (running count, current task per device).
 */
export const useTasksStore = defineStore('tasks', () => {
  const byDevice = ref<Record<string, string>>({})
  const runningCount = computed(() => new Set(Object.values(byDevice.value)).size)

  function setDeviceTask(serial: string, name: string | null): void {
    if (name) byDevice.value[serial] = name
    else delete byDevice.value[serial]
  }

  function taskOf(serial: string): string | null {
    return byDevice.value[serial] ?? null
  }

  function seedMock(serials: string[]): void {
    serials.forEach((serial, i) => {
      if (i % 3 !== 2) byDevice.value[serial] = mockTaskNames[i % mockTaskNames.length]
    })
  }

  return { byDevice, runningCount, setDeviceTask, taskOf, seedMock }
})
