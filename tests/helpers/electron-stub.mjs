// Stand-in for `electron` so main-process modules that only need `app` for the bundled adb path can be loaded.
export const app = { isPackaged: false, getAppPath: () => process.cwd() }
