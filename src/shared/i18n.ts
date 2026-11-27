/**
 * Locale handling shared by the main process, the renderer and the shared helpers.
 *
 * The message files only use plain `{name}` placeholders (plus the `a | b` plural syntax in keys that are
 * only used by the renderer), so the small `translate` below and vue-i18n read the very same messages.
 */
import en from './locales/en/index.ts'
import zhCN from './locales/zh-CN/index.ts'

export type Locale = 'zh-CN' | 'en'
/** what the user picks in the settings: a fixed language or "follow the system" */
export type LanguagePreference = Locale | 'system'

export const LOCALES: Locale[] = ['zh-CN', 'en']
export const DEFAULT_LOCALE: Locale = 'zh-CN'
export const LANGUAGE_PREFERENCES: LanguagePreference[] = ['system', 'zh-CN', 'en']

export const MESSAGES = { 'zh-CN': zhCN, en } as const

export type MessageParams = Record<string, string | number>
export type Translate = (key: string, params?: MessageParams) => string

/** Maps a BCP 47 tag such as `zh-Hans-CN` or `en-US` to a supported locale; Chinese stays Chinese, the rest is English. */
export function localeFromTag(tag: string | undefined | null): Locale {
  return tag && /^zh\b/i.test(tag) ? 'zh-CN' : 'en'
}

export function resolveLocale(preference: LanguagePreference, systemTag: string | undefined | null): Locale {
  return preference === 'system' ? localeFromTag(systemTag) : preference
}

export function isLanguagePreference(value: unknown): value is LanguagePreference {
  return typeof value === 'string' && (LANGUAGE_PREFERENCES as string[]).includes(value)
}

function lookup(locale: Locale, key: string): string | undefined {
  let node: unknown = MESSAGES[locale]
  for (const part of key.split('.')) {
    if (node === null || typeof node !== 'object') return undefined
    node = (node as Record<string, unknown>)[part]
  }
  return typeof node === 'string' ? node : undefined
}

/**
 * Looks a key up (falling back to the default locale, then to the key itself) and fills in `{name}` placeholders.
 * A message of the form `one | other` is a plural: it picks by the number `n` (`one` for exactly 1), like vue-i18n.
 */
export function translate(locale: Locale, key: string, params: MessageParams = {}): string {
  let text = lookup(locale, key) ?? lookup(DEFAULT_LOCALE, key) ?? key
  if (text.includes(' | ')) {
    const choices = text.split(' | ')
    text = Number(params.n) === 1 ? choices[0] : (choices[1] ?? choices[0])
  }
  return text.replace(/\{(\w+)\}/g, (match, name: string) => (name in params ? String(params[name]) : match))
}

let current: Locale = DEFAULT_LOCALE
let translator: Translate = (key, params) => translate(current, key, params)

/** Swaps the translator behind `tr`: the main process uses the plain one, the renderer plugs in vue-i18n. */
export function setTranslator(next: Translate): void {
  translator = next
}

/** Translates with the ambient translator; for code that has no access to a component or a store. */
export const tr: Translate = (key, params) => translator(key, params)

/** The locale used by the plain translator (the main process). */
export function setLocale(locale: Locale): void {
  current = locale
}

export function getLocale(): Locale {
  return current
}
