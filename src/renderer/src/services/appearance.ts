import { watch } from 'vue'
import { useSettingsStore, type AppSettings, type EditorFont, type ThemeMode, type UiFont } from '@/stores/settings'

export const UI_FONTS: Record<UiFont, string> = {
  default: "'Manrope', 'PingFang SC', 'Microsoft YaHei', sans-serif",
  system: "system-ui, -apple-system, 'PingFang SC', 'Microsoft YaHei', sans-serif"
}

export const EDITOR_FONTS: Record<EditorFont, string> = {
  mono: "'JetBrains Mono', ui-monospace, monospace",
  system: "ui-monospace, 'SF Mono', Menlo, Consolas, 'PingFang SC', 'Microsoft YaHei', monospace"
}

const lightQuery = window.matchMedia('(prefers-color-scheme: light)')
/** What was last saved. A preview paints over it and a cancel paints it back. */
let committed: AppSettings | null = null
/** What is on screen, which may be a theme preview. */
let active: AppSettings | null = null
let appliedZoom = -1

function paint(s: AppSettings): void {
  active = s
  const root = document.documentElement
  const light = s.theme === 'light' || (s.theme === 'system' && lightQuery.matches)
  const switching = root.classList.contains('theme-light') !== light

  // drop transitions for this frame, so a theme change recolours without sliding controls around
  if (switching) root.classList.add('theme-switching')
  // `dark` drives the tailwind dark variant, `theme-light` remaps the dark palette (see main.css)
  root.classList.toggle('dark', !light)
  root.classList.toggle('theme-light', light)
  // the first frame paints with transitions off; the class comes off after that paint
  if (switching) requestAnimationFrame(() => requestAnimationFrame(() => root.classList.remove('theme-switching')))

  root.style.setProperty('--font-display', UI_FONTS[s.uiFont])
  root.style.setProperty('--editor-font-family', EDITOR_FONTS[s.editorFont])
  root.style.setProperty('--editor-font-size', `${s.editorFontSize}px`)

  // setting the zoom again reflows the window, so only do it when the factor actually changes
  if (appliedZoom !== s.uiZoom) {
    appliedZoom = s.uiZoom
    window.scrctl.appearance.setZoomFactor(s.uiZoom)
  }
}

/** Applies the saved appearance settings to the document of the calling window. */
export function applyAppearance(s: AppSettings): void {
  committed = s
  paint(s)
}

/** Shows `theme` in this window only. Nothing is stored until the settings are saved. */
export function previewTheme(theme: ThemeMode): void {
  if (!committed) return
  paint({ ...committed, theme })
}

/** Drops a theme preview and paints the saved appearance again. */
export function restoreAppearance(): void {
  if (committed) paint(committed)
}

/** Keeps the document in sync with the settings, and with the system scheme in `system` mode. */
export function startAppearance(): void {
  const settings = useSettingsStore()
  applyAppearance(settings.settings)
  watch(() => settings.settings, applyAppearance, { deep: true })
  lightQuery.addEventListener('change', () => {
    if (active?.theme === 'system') paint(active)
  })
}
