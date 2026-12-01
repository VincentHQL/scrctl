/** Types and helpers shared by the main process (the model client) and the renderer (the assistant panel). */

/** What is saved about the model service; the API key is stored separately and never leaves the main process. */
export interface AiConfig {
  /** root of an OpenAI compatible API, e.g. https://api.openai.com/v1 */
  baseUrl: string
  model: string
  temperature: number
}

/** What the renderer sees: the config plus whether a key is known. */
export interface AiConfigView extends AiConfig {
  hasKey: boolean
  /** false when the key is only kept in memory (no system keychain to encrypt it with) */
  persisted: boolean
}

/** What the settings dialog sends: `apiKey` undefined keeps the saved key, an empty string removes it. */
export interface AiConfigInput extends AiConfig {
  apiKey?: string
}

/** What the model settings form edits. `apiKey` empty keeps the saved key unless `clearKey` is set. */
export interface AiForm {
  baseUrl: string
  model: string
  temperature: number
  apiKey: string
  clearKey: boolean
}

export function toAiForm(config?: AiConfig | null): AiForm {
  const source = config ?? DEFAULT_AI_CONFIG
  return { baseUrl: source.baseUrl, model: source.model, temperature: source.temperature, apiKey: '', clearKey: false }
}

export function toAiInput(form: AiForm): AiConfigInput {
  return {
    baseUrl: form.baseUrl,
    model: form.model,
    temperature: Number(form.temperature),
    // undefined keeps the saved key, an empty string removes it
    apiKey: form.clearKey ? '' : form.apiKey.trim() || undefined
  }
}

export interface AiToolSpec {
  name: string
  description: string
  /** JSON schema of the arguments */
  parameters: Record<string, unknown>
}

export interface AiToolCall {
  id: string
  type: 'function'
  function: { name: string; arguments: string }
}

export type AiMessage =
  | { role: 'system'; content: string }
  | { role: 'user'; content: string }
  | { role: 'assistant'; content: string | null; tool_calls?: AiToolCall[] }
  | { role: 'tool'; tool_call_id: string; content: string }

export interface AiChatRequest {
  /** chosen by the renderer, used for the stream events and to abort */
  id: string
  messages: AiMessage[]
  tools: AiToolSpec[]
}

export interface AiChatResult {
  message: Extract<AiMessage, { role: 'assistant' }>
  /** the finish reason of the model, e.g. stop, tool_calls or length */
  finish: string | null
}

/** A piece of the answer, while it is still being written. */
export interface AiStreamEvent {
  id: string
  text: string
}

export interface AiTestResult {
  ok: boolean
  /** the reason when not ok */
  message: string
}

export const DEFAULT_AI_CONFIG: AiConfig = {
  baseUrl: 'https://api.openai.com/v1',
  model: 'gpt-4o-mini',
  temperature: 0.2
}

/** Normalizes a saved or submitted config: unknown fields are dropped, bad values fall back to the defaults. */
export function normalizeAiConfig(raw: unknown): AiConfig {
  const source = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const baseUrl = typeof source.baseUrl === 'string' ? source.baseUrl.trim().replace(/\/+$/, '') : ''
  const model = typeof source.model === 'string' ? source.model.trim() : ''
  const temperature = typeof source.temperature === 'number' && Number.isFinite(source.temperature) ? source.temperature : DEFAULT_AI_CONFIG.temperature
  return {
    baseUrl: baseUrl || DEFAULT_AI_CONFIG.baseUrl,
    model: model || DEFAULT_AI_CONFIG.model,
    temperature: Math.min(2, Math.max(0, temperature))
  }
}

/** Whether `url` is an http(s) address. */
export function isHttpUrl(url: string): boolean {
  try {
    const parsed = new URL(url)
    return parsed.protocol === 'http:' || parsed.protocol === 'https:'
  } catch {
    return false
  }
}
