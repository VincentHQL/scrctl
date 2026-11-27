import app from './app.ts'
import devices from './devices.ts'
import main from './main.ts'
import settings from './settings.ts'
import studio from './studio.ts'
import tasks from './tasks.ts'

/**
 * Messages are plain strings with `{name}` placeholders. Do not use `|`, `@` or `$` in them, except for
 * the `one | other` plural form (keyed on `n`), because vue-i18n gives those characters a meaning.
 */
export default {
  ...app,
  ...devices,
  ...main,
  ...settings,
  ...studio,
  ...tasks
}
