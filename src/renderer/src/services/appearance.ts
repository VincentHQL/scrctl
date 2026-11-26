import { watch } from 'vue'
import { useSettingsStore, type AppSettings, type EditorFont, type UiFont } from '@/stores/settings'

export const UI_FONTS: Record<UiFont, string> = {
  default: "'Manrope', 'PingFang SC', 'Microsoft YaHei', sans-serif",
  system: "system-ui, -apple-system, 'PingFang SC', 'Microsoft YaHei', sans-serif"
}

export const EDITOR_FONTS: Record<EditorFont, string> = {
  mono: "'JetBrains Mono', ui-monospace, monospace",
  system: "ui-monospace, 'SF Mono', Menlo, Consolas, 'PingFang SC', 'Microsoft YaHei', monospace"
}

const lightQuery = window.matchMedia('(prefers-color-scheme: light)')
let current: AppSettings | null = null

/** Applies the appearance settings to the document of the calling window. */
export function applyAppearance(s: AppSettings): void {
  current = s
  const root = document.documentElement
  const light = s.theme === 'light' || (s.theme === 'system' && lightQuery.matches)

  // `dark` drives the tailwind dark variant, `theme-light` remaps the dark palette (see main.css)
  root.classList.toggle('dark', !light)
  root.classList.toggle('theme-light', light)

  root.style.setProperty('--font-display', UI_FONTS[s.uiFont])
  root.style.setProperty('--editor-font-family', EDITOR_FONTS[s.editorFont])
  root.style.setProperty('--editor-font-size', `${s.editorFontSize}px`)

  window.scrctl.appearance.setZoomFactor(s.uiZoom)
}

/** Keeps the document in sync with the settings, and with the system scheme in `system` mode. */
export function startAppearance(): void {
  const settings = useSettingsStore()
  applyAppearance(settings.settings)
  watch(() => settings.settings, applyAppearance, { deep: true })
  lightQuery.addEventListener('change', () => {
    if (current?.theme === 'system') applyAppearance(current)
  })
}
