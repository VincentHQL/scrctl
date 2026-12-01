import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import { DEFAULT_AI_CONFIG, type AiConfigView, type AiMessage } from '@shared/ai'
import { t } from '@/i18n'
import { executeTool, undoChange, type DeviceInfoLite, type Proposal, type ToolContext, type Undo } from '@/components/studio/ai/aiTools'
import { compactMessages, parseArgs, summarizeArgs } from '@/components/studio/ai/editOps'
import { buildSystemPrompt } from '@/components/studio/ai/prompt'
import { AI_TOOLS } from '@/components/studio/ai/toolSpecs'
import { useDevicesStore } from '@/stores/devices'
import { scriptError, useScriptsStore } from '@/stores/scripts'
import { useUiStore } from '@/stores/ui'

/** model calls per question: a runaway loop of tool calls stops here and the user can say "continue" */
export const MAX_STEPS = 15

export type ToolStatus = 'running' | 'waiting' | 'done' | 'error'
export type Decision = 'pending' | 'accepted' | 'rejected'

export interface UserItem {
  id: number
  kind: 'user'
  text: string
}

export interface AssistantItem {
  id: number
  kind: 'assistant'
  text: string
  streaming: boolean
}

export interface ToolItem {
  id: number
  kind: 'tool'
  name: string
  summary: string
  status: ToolStatus
  detail: string
  proposal: Proposal | null
  decision: Decision | null
  undo: Undo | null
  undone: boolean
}

export interface NoticeItem {
  id: number
  kind: 'notice'
  tone: 'error' | 'info'
  text: string
}

export type ChatItem = UserItem | AssistantItem | ToolItem | NoticeItem

export const useAssistantStore = defineStore('assistant', () => {
  const scripts = useScriptsStore()
  const devices = useDevicesStore()
  const ui = useUiStore()

  const config = ref<AiConfigView | null>(null)
  const items = ref<ChatItem[]>([])
  const running = ref(false)

  /** what the model sees: the whole conversation including tool calls and results */
  let history: AiMessage[] = []
  let seq = 0
  let chatId = ''
  let stopped = false
  let streamTarget: AssistantItem | null = null
  let stopStream: (() => void) | null = null
  const resolvers = new Map<number, (accepted: boolean) => void>()
  /** devices the user has allowed scripts to run on during this session */
  const runApproved = new Set<string>()

  /** the change that waits for the user, shown as a diff in the editor */
  const review = computed<ToolItem | null>(() => {
    for (const item of items.value) {
      if (item.kind === 'tool' && item.decision === 'pending' && item.proposal?.kind === 'write') return item
    }
    return null
  })
  const pending = computed(() => items.value.some((item) => item.kind === 'tool' && item.decision === 'pending'))
  /** without a key the default service (OpenAI) cannot answer; a custom address may be a local model that needs none */
  const needsSetup = computed(() => !!config.value && !config.value.hasKey && config.value.baseUrl === DEFAULT_AI_CONFIG.baseUrl)

  function add<T extends ChatItem>(item: T): T {
    items.value.push(item)
    return items.value[items.value.length - 1] as T
  }

  function remove(item: ChatItem): void {
    const index = items.value.findIndex((entry) => entry.id === item.id)
    if (index >= 0) items.value.splice(index, 1)
  }

  function notice(text: string, tone: NoticeItem['tone'] = 'info'): void {
    add({ id: ++seq, kind: 'notice', tone, text })
  }

  async function loadConfig(): Promise<void> {
    try {
      config.value = await window.scrctl.ai.getConfig()
    } catch {
      config.value = null
    }
  }

  /** The model is edited in the settings of the main window: bring them forward on the model tab. */
  function openSettings(): void {
    void window.scrctl.windows.openSettings('model')
  }

  /** the settings are changed in another window, so look again when this one comes back to the front */
  function onFocus(): void {
    void loadConfig()
  }

  function init(): void {
    stopStream?.()
    stopStream = window.scrctl.ai.onStream((event) => {
      if (event.id === chatId && streamTarget) streamTarget.text += event.text
    })
    window.addEventListener('focus', onFocus)
    void loadConfig()
  }

  function dispose(): void {
    stop()
    stopStream?.()
    stopStream = null
    window.removeEventListener('focus', onFocus)
  }

  function deviceInfo(): DeviceInfoLite | null {
    const serial = scripts.deviceSerial
    if (!serial) return null
    const device = devices.list.find((item) => item.serial === serial)
    if (!device) return null
    return { serial, label: `${device.model || device.serial} #${device.number}`, online: device.state === 'online' }
  }

  function contextOf(): string {
    const tab = scripts.activeTab
    if (!tab) return ''
    const selection = scripts.selection
    let text = `\n\n[editor] project: ${tab.project}, file: ${tab.path}, cursor: line ${scripts.cursor.line}`
    if (selection) {
      text += `, selected lines ${selection.startLine}-${selection.endLine}`
      if (selection.text.length <= 2000) text += `:\n\`\`\`\n${selection.text}\n\`\`\``
    }
    return text
  }

  function toolContext(tool: ToolItem): ToolContext {
    return {
      scripts,
      device: deviceInfo,
      cancelled: () => stopped,
      propose(proposal) {
        tool.proposal = proposal
        tool.decision = 'pending'
        tool.status = 'waiting'
        return new Promise<boolean>((resolve) => {
          resolvers.set(tool.id, (accepted) => {
            tool.decision = accepted ? 'accepted' : 'rejected'
            tool.status = 'running'
            resolve(accepted)
          })
        })
      },
      async confirmRun(device) {
        if (runApproved.has(device.serial)) return true
        const ok = await ui.confirm(t('studio.assistant.runConfirmTitle'), t('studio.assistant.runConfirmMessage', { device: device.label }))
        if (ok) runApproved.add(device.serial)
        return ok
      }
    }
  }

  /** The user's answer to a proposed change of a tool card. */
  function decide(id: number, accepted: boolean): void {
    const resolve = resolvers.get(id)
    if (!resolve) return
    resolvers.delete(id)
    resolve(accepted)
  }

  async function runCall(call: { id: string; function: { name: string; arguments: string } }): Promise<string> {
    const parsed = parseArgs(call.function.arguments)
    const tool = add<ToolItem>({
      id: ++seq,
      kind: 'tool',
      name: call.function.name,
      summary: parsed.ok ? summarizeArgs(parsed.value) : '',
      status: 'running',
      detail: '',
      proposal: null,
      decision: null,
      undo: null,
      undone: false
    })
    if (!parsed.ok) {
      tool.status = 'error'
      tool.detail = parsed.error
      return JSON.stringify({ error: parsed.error })
    }
    const outcome = await executeTool(call.function.name, parsed.value, toolContext(tool))
    tool.status = outcome.ok ? 'done' : 'error'
    tool.detail = outcome.detail ?? ''
    tool.undo = outcome.undo ?? null
    return outcome.content
  }

  async function loop(): Promise<void> {
    running.value = true
    stopped = false
    try {
      for (let step = 0; step < MAX_STEPS; step++) {
        if (stopped) break
        const bubble = add<AssistantItem>({ id: ++seq, kind: 'assistant', text: '', streaming: true })
        streamTarget = bubble
        chatId = `chat-${Date.now().toString(36)}-${step}`
        let result
        try {
          result = await window.scrctl.ai.chat({
            id: chatId,
            messages: [{ role: 'system', content: buildSystemPrompt() }, ...compactMessages(history)],
            tools: AI_TOOLS
          })
        } catch (error) {
          if (!bubble.text) remove(bubble)
          else bubble.streaming = false
          if (!stopped) notice(scriptError(error), 'error')
          return
        }
        streamTarget = null
        bubble.streaming = false
        bubble.text = result.message.content ?? bubble.text
        if (!bubble.text.trim()) remove(bubble)
        history.push(result.message)
        const calls = result.message.tool_calls ?? []
        if (!calls.length) {
          if (result.finish === 'length') notice(t('studio.assistant.cutOff'))
          return
        }
        for (const call of calls) {
          if (stopped) {
            history.push({ role: 'tool', tool_call_id: call.id, content: JSON.stringify({ error: 'cancelled by the user' }) })
            continue
          }
          history.push({ role: 'tool', tool_call_id: call.id, content: await runCall(call) })
        }
        if (step === MAX_STEPS - 1 && !stopped) notice(t('studio.assistant.stepLimit', { n: MAX_STEPS }))
      }
    } finally {
      streamTarget = null
      running.value = false
    }
  }

  async function send(text: string): Promise<void> {
    const content = text.trim()
    if (!content || running.value) return
    // the model may have just been set up in the main window
    await loadConfig()
    if (needsSetup.value) {
      openSettings()
      ui.notify(t('studio.assistant.needSetup'), 'info')
      return
    }
    add<UserItem>({ id: ++seq, kind: 'user', text: content })
    history.push({ role: 'user', content: content + contextOf() })
    await loop()
  }

  /** Offers the code of an answer as the new text of the open file; the user sees the diff first. */
  async function applyCode(code: string): Promise<void> {
    const tab = scripts.activeTab
    if (running.value) return
    if (!tab) {
      ui.notify(t('studio.assistant.noFile'), 'info')
      return
    }
    running.value = true
    stopped = false
    try {
      await runCall({
        id: `local-${++seq}`,
        function: { name: 'write_file', arguments: JSON.stringify({ project: tab.project, path: tab.path, content: code }) }
      })
    } finally {
      running.value = false
    }
  }

  /** Stops the answer being written, pending questions, and the script the assistant started. */
  function stop(): void {
    if (!running.value) return
    stopped = true
    void window.scrctl.ai.abort(chatId)
    for (const id of [...resolvers.keys()]) decide(id, false)
    if (scripts.testing) scripts.stopTest()
  }

  async function undo(item: ToolItem): Promise<void> {
    if (!item.undo || item.undone) return
    try {
      await undoChange(scripts, item.undo)
      item.undone = true
    } catch (error) {
      ui.notify(scriptError(error), 'error')
    }
  }

  function reset(): void {
    stop()
    items.value = []
    history = []
  }

  return { config, items, running, review, pending, needsSetup, init, dispose, openSettings, send, applyCode, stop, decide, undo, reset }
})
