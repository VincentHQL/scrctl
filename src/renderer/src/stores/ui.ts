import { defineStore } from 'pinia'
import { ref } from 'vue'

export interface PromptRequest {
  title: string
  message?: string
  placeholder?: string
  initial?: string
  confirmLabel?: string
  /** when set, the dialog only asks for confirmation */
  confirmOnly?: boolean
}

export type MessageKind = 'info' | 'success' | 'error'

export const useUiStore = defineStore('ui', () => {
  const message = ref<{ text: string; kind: MessageKind } | null>(null)
  const prompt = ref<(PromptRequest & { resolve: (value: string | null) => void }) | null>(null)
  const infoSerial = ref<string | null>(null)
  /** device whose companion QR invite dialog is open */
  const companionSerial = ref<string | null>(null)
  /** device whose stream parameters are being edited */
  const streamSerial = ref<string | null>(null)
  const addDeviceOpen = ref(false)
  const settingsOpen = ref(false)
  /** the tab the settings should open on (read once when they open); null for the first one */
  const settingsTab = ref<string | null>(null)
  let messageTimer: ReturnType<typeof setTimeout> | null = null

  function notify(text: string, kind: MessageKind = 'info'): void {
    message.value = { text, kind }
    if (messageTimer) clearTimeout(messageTimer)
    messageTimer = setTimeout(() => {
      message.value = null
    }, 8000)
  }

  /** Asks for a line of text; resolves to null when cancelled. */
  function ask(request: PromptRequest): Promise<string | null> {
    return new Promise((resolve) => {
      prompt.value?.resolve(null)
      prompt.value = { ...request, resolve }
    })
  }

  function confirm(title: string, message?: string): Promise<boolean> {
    return ask({ title, message, confirmOnly: true }).then((v) => v !== null)
  }

  function answer(value: string | null): void {
    const current = prompt.value
    prompt.value = null
    current?.resolve(value)
  }

  return {
    message,
    prompt,
    infoSerial,
    companionSerial,
    streamSerial,
    addDeviceOpen,
    settingsOpen,
    settingsTab,
    notify,
    ask,
    confirm,
    answer
  }
})
