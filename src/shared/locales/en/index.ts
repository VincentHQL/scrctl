import type zhCN from '../zh-CN/index.ts'
import app from './app.ts'
import devices from './devices.ts'
import main from './main.ts'
import settings from './settings.ts'
import studio from './studio.ts'
import tasks from './tasks.ts'

const en: typeof zhCN = {
  ...app,
  ...devices,
  ...main,
  ...settings,
  ...studio,
  ...tasks
}

export default en
