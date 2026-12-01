import { BrowserWindow, ipcMain, net, safeStorage } from 'electron'
import { AiStore, chatCompletion, testConnection, type KeyCrypto } from './ai'
import { tr } from '../shared/i18n.ts'
import { IPC } from '../shared/ipc'
import { normalizeAiConfig, type AiChatRequest, type AiConfigInput, type AiMessage, type AiToolSpec } from '../shared/ai'

const MAX_MESSAGES = 400
const MAX_REQUEST_CHARS = 4_000_000

/** safeStorage: the key is encrypted with the system keychain of the user. */
export const systemCrypto: KeyCrypto = {
  available: () => safeStorage.isEncryptionAvailable(),
  encrypt: (text) => safeStorage.encryptString(text).toString('base64'),
  decrypt: (data) => safeStorage.decryptString(Buffer.from(data, 'base64'))
}

const ROLES = new Set(['system', 'user', 'assistant', 'tool'])

/** Keeps what a page may send to the model API: plain chat messages and tool specs, nothing else. */
function sanitizeRequest(raw: unknown): AiChatRequest {
  const request = (raw ?? {}) as { id?: unknown; messages?: unknown; tools?: unknown }
  if (typeof request.id !== 'string' || !request.id) throw new Error(tr('ai.badRequest'))
  if (!Array.isArray(request.messages) || request.messages.length === 0 || request.messages.length > MAX_MESSAGES) {
    throw new Error(tr('ai.badRequest'))
  }
  if (JSON.stringify(request.messages).length > MAX_REQUEST_CHARS) throw new Error(tr('ai.tooLong'))
  for (const message of request.messages as AiMessage[]) {
    if (!message || typeof message !== 'object' || !ROLES.has(message.role)) throw new Error(tr('ai.badRequest'))
  }
  const tools = Array.isArray(request.tools) ? (request.tools as AiToolSpec[]).filter((t) => typeof t?.name === 'string') : []
  return { id: request.id, messages: request.messages as AiMessage[], tools }
}

/** Settings, test and chat of the script assistant. */
export function registerAiIpc(store: AiStore): void {
  const running = new Map<string, AbortController>()

  ipcMain.handle(IPC.aiGetConfig, () => store.view())
  ipcMain.handle(IPC.aiSetConfig, (_e, input: AiConfigInput) => store.set(input))
  ipcMain.handle(IPC.aiTest, (_e, input: AiConfigInput) => {
    const key = typeof input?.apiKey === 'string' ? input.apiKey.trim() : store.apiKey()
    return testConnection(normalizeAiConfig(input), key, net.fetch as unknown as typeof fetch)
  })
  ipcMain.handle(IPC.aiChat, async (e, raw: unknown) => {
    const request = sanitizeRequest(raw)
    if (running.has(request.id)) throw new Error(tr('ai.badRequest'))
    const controller = new AbortController()
    running.set(request.id, controller)
    const win = BrowserWindow.fromWebContents(e.sender)
    const onClosed = (): void => controller.abort()
    win?.once('closed', onClosed)
    try {
      return await chatCompletion({
        config: store.current(),
        apiKey: store.apiKey(),
        messages: request.messages,
        tools: request.tools,
        signal: controller.signal,
        fetch: net.fetch as unknown as typeof fetch,
        onText: (text) => {
          if (win && !win.isDestroyed()) win.webContents.send(IPC.aiStream, { id: request.id, text })
        }
      })
    } finally {
      running.delete(request.id)
      win?.removeListener('closed', onClosed)
    }
  })
  ipcMain.handle(IPC.aiAbort, (_e, id: unknown) => {
    if (typeof id === 'string') running.get(id)?.abort()
  })
}
