import { watch } from 'vue'
import { i18n } from '@/i18n'
import { useSettingsStore } from '@/stores/settings'
import { resolveLocale, type LanguagePreference, type Locale } from '@shared/i18n'

/** The locale a language preference ends up with in this window. */
export function effectiveLocale(preference: LanguagePreference): Locale {
  return resolveLocale(preference, navigator.language)
}

/** Switches the renderer (and, through the main process, native dialogs and titles) to the preferred language. */
export function applyLanguage(preference: LanguagePreference): void {
  const locale = effectiveLocale(preference)
  i18n.global.locale.value = locale
  document.documentElement.lang = locale
  void window.scrctl.i18n.setLocale(locale)
}

/** Keeps the language in sync with the settings of every window. */
export function startLocale(): void {
  const settings = useSettingsStore()
  applyLanguage(settings.settings.language)
  watch(() => settings.settings.language, applyLanguage)
}
