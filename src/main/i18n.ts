import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { getLocale, LOCALES, localeFromTag, setLocale, type Locale } from '../shared/i18n.ts'

/**
 * The language of the main process: dialogs, window titles, task and script messages. The language setting
 * lives in the renderer (localStorage), so the renderer reports the resolved locale and it is kept in a small
 * file; that way the next start already speaks the right language before any window has loaded.
 */
let file: string | null = null
const listeners = new Set<(locale: Locale) => void>()

function isLocale(value: unknown): value is Locale {
  return typeof value === 'string' && (LOCALES as string[]).includes(value)
}

/** Reads the stored locale, or derives it from the system language on the first run. */
export function initMainLocale(path: string | null, systemTag: string | undefined): void {
  file = path
  let stored: unknown
  if (path) {
    try {
      stored = (JSON.parse(readFileSync(path, 'utf8')) as { locale?: unknown }).locale
    } catch {
      stored = undefined
    }
  }
  setLocale(isLocale(stored) ? stored : localeFromTag(systemTag))
}

/** Switches the language of the main process and tells the listeners (window titles). Invalid values are ignored. */
export function changeMainLocale(locale: unknown): void {
  if (!isLocale(locale) || locale === getLocale()) return
  setLocale(locale)
  if (file) {
    try {
      mkdirSync(dirname(file), { recursive: true })
      writeFileSync(file, JSON.stringify({ locale }), 'utf8')
    } catch {
      // a language that is not remembered is only a small inconvenience
    }
  }
  for (const listener of listeners) listener(locale)
}

export function onMainLocaleChange(listener: (locale: Locale) => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}
