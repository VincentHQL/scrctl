import { createI18n } from 'vue-i18n'
import { DEFAULT_LOCALE, MESSAGES, setTranslator, type Locale } from '@shared/i18n'

/** The renderer's vue-i18n instance; the locale is driven by the language setting (see services/locale.ts). */
export const i18n = createI18n({
  legacy: false,
  locale: DEFAULT_LOCALE,
  fallbackLocale: DEFAULT_LOCALE,
  messages: MESSAGES as unknown as Record<Locale, Record<string, string>>,
  // keys are checked by tests/locales.test.ts, a missing one shows the key and must not spam the console
  missingWarn: false,
  fallbackWarn: false
})

/** Translates outside of components (stores, services). Reads the reactive locale, so templates re-render on a switch. */
export const t = (i18n.global as unknown as { t: unknown }).t as (key: string, named?: Record<string, unknown>, plural?: number) => string

/** Translates a message that depends on a count: `{n}` is filled in and `one | other` plurals pick by it. */
export function tn(key: string, n: number, params: Record<string, string | number> = {}): string {
  return t(key, { n, ...params }, n)
}

// shared helpers (schedule text, address parsing) translate through the same instance
setTranslator((key, params) => (typeof params?.n === 'number' ? tn(key, params.n, params) : t(key, params ?? {})))
