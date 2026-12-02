/** What happens when the user closes the main window. */
export type CloseAction = 'ask' | 'tray' | 'quit'

export type TrayPrefs = {
  closeAction: CloseAction
}

export const CLOSE_ACTIONS: CloseAction[] = ['ask', 'tray', 'quit']

export const DEFAULT_TRAY_PREFS: TrayPrefs = { closeAction: 'ask' }

export function isCloseAction(value: unknown): value is CloseAction {
  return typeof value === 'string' && (CLOSE_ACTIONS as string[]).includes(value)
}

export function parseTrayPrefs(raw: unknown): TrayPrefs {
  const closeAction =
    raw && typeof raw === 'object' && isCloseAction((raw as { closeAction?: unknown }).closeAction)
      ? (raw as { closeAction: CloseAction }).closeAction
      : DEFAULT_TRAY_PREFS.closeAction
  return { closeAction }
}
