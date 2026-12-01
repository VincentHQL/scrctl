import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { tr } from '../shared/i18n.ts'
import {
  isHttpUrl,
  normalizeAiConfig,
  DEFAULT_AI_CONFIG,
  type AiChatResult,
  type AiConfig,
  type AiConfigInput,
  type AiConfigView,
  type AiMessage,
  type AiTestResult,
  type AiToolCall,
  type AiToolSpec
} from '../shared/ai.ts'

/** The model client of the script assistant: an OpenAI compatible chat API, streamed, with tool calls. */

// --- configuration and key storage ---------------------------------------------------------------

/** Encrypts the API key for the file; Electron's safeStorage in the app, a fake in the tests. */
export interface KeyCrypto {
  available(): boolean
  encrypt(text: string): string
  decrypt(data: string): string
}

/**
 * The model settings. They live in a small JSON file; the key is only written encrypted, and when
 * the system cannot encrypt it, the key stays in memory until the app quits.
 */
export class AiStore {
  private config: AiConfig = { ...DEFAULT_AI_CONFIG }
  private key = ''
  private persisted = true

  private readonly file: string | null
  private readonly crypto: KeyCrypto

  constructor(file: string | null, crypto: KeyCrypto) {
    this.file = file
    this.crypto = crypto
  }

  /** Reads the saved settings; a missing or damaged file means the defaults. */
  load(): void {
    if (!this.file) return
    try {
      const raw = JSON.parse(readFileSync(this.file, 'utf8')) as Record<string, unknown>
      this.config = normalizeAiConfig(raw)
      if (typeof raw.key === 'string' && raw.key && this.crypto.available()) this.key = this.crypto.decrypt(raw.key)
    } catch {
      // first run, a damaged file, or a key encrypted for another user
    }
  }

  view(): AiConfigView {
    return { ...this.config, hasKey: this.key.length > 0, persisted: this.persisted }
  }

  apiKey(): string {
    return this.key
  }

  current(): AiConfig {
    return { ...this.config }
  }

  /** Validates, applies and saves the settings; rejects with a readable message. */
  set(input: AiConfigInput): AiConfigView {
    const next = normalizeAiConfig(input)
    if (!isHttpUrl(next.baseUrl)) throw new Error(tr('ai.badUrl'))
    this.config = next
    if (typeof input.apiKey === 'string') this.key = input.apiKey.trim()
    this.save()
    return this.view()
  }

  private save(): void {
    if (!this.file) return
    const out: Record<string, unknown> = { ...this.config }
    this.persisted = true
    if (this.key) {
      if (this.crypto.available()) out.key = this.crypto.encrypt(this.key)
      else this.persisted = false
    }
    try {
      mkdirSync(dirname(this.file), { recursive: true })
      writeFileSync(this.file, JSON.stringify(out, null, 2), { encoding: 'utf8', mode: 0o600 })
    } catch {
      this.persisted = false
    }
  }
}

// --- streaming ------------------------------------------------------------------------------------

/** Splits a server-sent-events stream into the `data:` payloads of its events. */
export class SseParser {
  private buffer = ''

  /** Feeds a piece of text, returns the payloads of the events it completed. */
  push(chunk: string): string[] {
    this.buffer += chunk
    const out: string[] = []
    for (;;) {
      const match = /\r?\n\r?\n/.exec(this.buffer)
      if (!match) break
      const block = this.buffer.slice(0, match.index)
      this.buffer = this.buffer.slice(match.index + match[0].length)
      const data = dataOf(block)
      if (data !== null) out.push(data)
    }
    return out
  }

  /** The payload of an event the stream ended in the middle of, if any. */
  flush(): string[] {
    const data = dataOf(this.buffer)
    this.buffer = ''
    return data === null ? [] : [data]
  }
}

function dataOf(block: string): string | null {
  const lines = block
    .split(/\r?\n/)
    .filter((line) => line.startsWith('data:'))
    .map((line) => line.slice(5).replace(/^ /, ''))
  return lines.length ? lines.join('\n') : null
}

export interface ChatOptions {
  config: AiConfig
  apiKey: string
  messages: AiMessage[]
  tools?: AiToolSpec[]
  signal?: AbortSignal
  /** called with every piece of the answer text as it arrives */
  onText?: (text: string) => void
  fetch?: typeof fetch
}

/** `{base}/chat/completions` */
export function endpoint(config: AiConfig): string {
  return `${config.baseUrl.replace(/\/+$/, '')}/chat/completions`
}

/** Request body of a streamed chat call. */
export function chatBody(config: AiConfig, messages: AiMessage[], tools: AiToolSpec[] = []): Record<string, unknown> {
  return {
    model: config.model,
    messages,
    temperature: config.temperature,
    stream: true,
    ...(tools.length
      ? {
          tools: tools.map((tool) => ({
            type: 'function',
            function: { name: tool.name, description: tool.description, parameters: tool.parameters }
          }))
        }
      : {})
  }
}

interface PartialCall {
  id: string
  name: string
  args: string
}

/** Folds the stream chunks of the model into one assistant message. */
export class ChatAccumulator {
  text = ''
  finish: string | null = null
  private calls = new Map<number, PartialCall>()

  /** Applies one parsed chunk; returns the text it added. */
  add(chunk: unknown): string {
    const choice = (chunk as { choices?: Record<string, unknown>[] } | null)?.choices?.[0]
    if (!choice) return ''
    if (typeof choice.finish_reason === 'string') this.finish = choice.finish_reason
    const delta = (choice.delta ?? {}) as { content?: unknown; tool_calls?: unknown }
    let added = ''
    if (typeof delta.content === 'string') {
      added = delta.content
      this.text += added
    }
    if (Array.isArray(delta.tool_calls)) {
      for (const raw of delta.tool_calls as Record<string, unknown>[]) {
        const index = typeof raw.index === 'number' ? raw.index : 0
        const call = this.calls.get(index) ?? { id: '', name: '', args: '' }
        if (typeof raw.id === 'string' && raw.id) call.id = raw.id
        const fn = (raw.function ?? {}) as { name?: unknown; arguments?: unknown }
        if (typeof fn.name === 'string') call.name += fn.name
        if (typeof fn.arguments === 'string') call.args += fn.arguments
        this.calls.set(index, call)
      }
    }
    return added
  }

  result(): AiChatResult {
    const toolCalls: AiToolCall[] = [...this.calls.entries()]
      .sort((a, b) => a[0] - b[0])
      .filter(([, call]) => call.name)
      .map(([index, call]) => ({
        id: call.id || `call_${index}`,
        type: 'function' as const,
        function: { name: call.name, arguments: call.args || '{}' }
      }))
    return {
      message: { role: 'assistant', content: this.text || null, ...(toolCalls.length ? { tool_calls: toolCalls } : {}) },
      finish: this.finish
    }
  }
}

/** Makes a message that may contain the key safe to show. */
function redact(text: string, key: string): string {
  return key ? text.split(key).join('***') : text
}

/** Pulls the human readable part out of an error response of the API. */
function errorDetail(body: string): string {
  try {
    const parsed = JSON.parse(body) as { error?: { message?: unknown } | string; message?: unknown }
    const error = parsed.error
    if (typeof error === 'string') return error
    if (error && typeof error.message === 'string') return error.message
    if (typeof parsed.message === 'string') return parsed.message
  } catch {
    // not JSON
  }
  return body.slice(0, 300)
}

/** Sends the conversation to the model and resolves to its (possibly tool calling) answer. */
export async function chatCompletion(options: ChatOptions): Promise<AiChatResult> {
  const doFetch = options.fetch ?? fetch
  let response: Response
  try {
    response = await doFetch(endpoint(options.config), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'text/event-stream',
        ...(options.apiKey ? { Authorization: `Bearer ${options.apiKey}` } : {})
      },
      body: JSON.stringify(chatBody(options.config, options.messages, options.tools)),
      signal: options.signal
    })
  } catch (error) {
    if (options.signal?.aborted) throw error
    throw new Error(tr('ai.network', { reason: redact(error instanceof Error ? error.message : String(error), options.apiKey) }))
  }
  if (!response.ok) {
    const detail = redact(errorDetail(await response.text().catch(() => '')), options.apiKey)
    throw new Error(tr('ai.http', { status: response.status, detail: detail || response.statusText }))
  }
  if (!response.body) throw new Error(tr('ai.badStream'))

  const parser = new SseParser()
  const accumulator = new ChatAccumulator()
  const decoder = new TextDecoder()
  let done = false
  const handle = (payloads: string[]): void => {
    for (const payload of payloads) {
      if (payload.trim() === '[DONE]') {
        done = true
        return
      }
      let chunk: unknown
      try {
        chunk = JSON.parse(payload)
      } catch {
        continue
      }
      const error = (chunk as { error?: { message?: unknown } })?.error
      if (error) throw new Error(tr('ai.http', { status: 200, detail: redact(String(error.message ?? 'error'), options.apiKey) }))
      const added = accumulator.add(chunk)
      if (added) options.onText?.(added)
    }
  }
  const reader = response.body.getReader()
  try {
    while (!done) {
      const { value, done: finished } = await reader.read()
      if (finished) break
      handle(parser.push(decoder.decode(value, { stream: true })))
    }
    if (!done) handle(parser.flush())
  } finally {
    reader.cancel().catch(() => undefined)
  }
  return accumulator.result()
}

/** Checks the settings with a tiny request; stops reading as soon as the model starts to answer. */
export async function testConnection(config: AiConfig, apiKey: string, doFetch?: typeof fetch): Promise<AiTestResult> {
  if (!isHttpUrl(config.baseUrl)) return { ok: false, message: tr('ai.badUrl') }
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 20_000)
  let answered = false
  try {
    await chatCompletion({
      config,
      apiKey,
      messages: [{ role: 'user', content: 'ping' }],
      signal: controller.signal,
      fetch: doFetch,
      onText: () => {
        answered = true
        controller.abort()
      }
    })
    return { ok: true, message: '' }
  } catch (error) {
    if (answered) return { ok: true, message: '' }
    if (controller.signal.aborted) return { ok: false, message: tr('ai.timeout') }
    return { ok: false, message: error instanceof Error ? error.message : String(error) }
  } finally {
    clearTimeout(timer)
  }
}
