import { app } from 'electron'
import { join } from 'node:path'

/** Must match the scrcpy-server jar shipped in resources/. */
export const SERVER_VERSION = '4.1'

export function serverFile(): string {
  return app.isPackaged
    ? join(process.resourcesPath, 'scrcpy-server')
    : join(app.getAppPath(), 'resources', 'scrcpy-server')
}

/** OpenCV and OCR native libraries per ABI (see `npm run fetch:natives`); may be missing, then scripts can not use them. */
export function nativeLibsDir(): string {
  return app.isPackaged
    ? join(process.resourcesPath, 'jsrunner-native')
    : join(app.getAppPath(), 'resources', 'jsrunner-native')
}

/** The device side script engine (a dex jar built from `../jsrunner`, see `npm run build:jsrunner`). */
export function jsrunnerFile(): string {
  return app.isPackaged
    ? join(process.resourcesPath, 'jsrunner')
    : join(app.getAppPath(), 'resources', 'jsrunner')
}
