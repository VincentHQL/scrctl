# jsrunner API reference for the script assistant

Scripts run on an Android device inside `jsrunner`: an AutoJs6 script engine ported to a shell process (`app_process`, uid shell). The language is Rhino (ES6 level, interpreted mode), not Node.js and not a browser. Everything below is what exists; anything not listed here must not be used.

## overview

- One run = one script process. There is no UI: scripts cannot show windows, dialogs or floating windows.
- Not available (typeof is `undefined`): `ui`, `dialogs`, `floaty`, `toast*`, `getClip`, `isUiThread`, `axios`, `cheerio`, `dayjs`, `i18n`, `pangu`, `console.input`, `console.rawInput`, `app.autojs`, dual-app functions (`app.launchDual*`), `images.imread`, `images.cvtColor`, `images.matToImage`, `images.findCircles`, `images.quantize`, `mime.getMimeTypes`.
- Do not use Node.js APIs (`fs`, `path`, `process`, `Buffer`, `import`/`export`, top level `await`). Use `files`, `console`, `require` and `module.exports` / `exports`.
- Write plain ES5/ES6 that Rhino understands. Prefer `var`, `function`, and avoid exotic syntax (optional chaining, `??`, class fields, BigInt literals are NOT safe).
- Everything is synchronous by default. `sleep(ms)` blocks. `setTimeout`/`setInterval` keep the script alive until they finish.
- Each run starts with an empty temporary folder on the device. `files.cwd()` is the project folder pushed to the device (read-only intent, edits are discarded after the run).
- The script has no stdin. Output goes through `console.log/info/warn/error`; it shows up in the debug console of the editor. An uncaught exception ends the run with exit code 1 and the message and stack are reported.

## project

- A project is a folder in the script library with a `project.json`:
  ```json
  { "id": "my-project", "entry": "src/main.js", "description": "", "args": { "key": "default value" } }
  ```
- `entry` is the script that runs (via `Module.runMain`, so `exports` / `module` / `require` / `__filename` / `__dirname` are available). The test button uses `project.json`'s entry; do not rely on running a library file under `src/lib/` alone.
- `args` are defaults. Task arguments are merged over them at the top level. Read them with `engines.myEngine().execArgv` (an object). The device serial is always in `execArgv._serial`.
- `require('src/lib/x')` resolves from the project root in the entry script; inside modules use relative paths (`require('./x')`, `require('../lib/y')`). Modules use `module.exports = ...` or `exports.name = ...`.
- Allowed file types in the library: `.js`, `.json`, `.yaml`, `.yml`, `.txt` (max 512 KB each). Images for templates cannot be created from the editor.

## globals

- Scalars: `isNullish`, `isJavaObject`, `isInteger`, `isPrimitive`, `isObject`, `isEmptyObject`, `species(x)` (type name), `random()`, `random(min, max)` (integers).
- `wait(condition, limitMs?, intervalMs?, callbacks?)` synchronous polling: returns true/false (or the `then`/`else` callback result).
- State: `isStopped()`, `isRunning()`, `exit()` stops the script, `requiresApi(level)`.
- Screen scaling: `WIDTH`, `HEIGHT` (follow rotation), `cX(x, base?)`, `cY(y, base?)`, `setScaleBases(baseX, baseY)` (can only be set once), `setScreenMetrics(w, h)`.
- `runtime` (`runtime.sleep`, `runtime.shell`, `runtime.getProperty/putProperty/removeProperty`) and the module objects `util`, `files`, `device`, `app`, `console`, `engines`.
- Java access: `java.lang.String`, `android.graphics.Bitmap`, `new File(path)`, `StandardCharsets`, `TimeUnit`, `Locale`, `AtomicLong`, `ReentrantLock`, `ByteArrayOutputStream`, `Intent`, `Build`, `Uri`.

## console

`console.log / info / warn / error / verbose / debug`, with `printf` style placeholders (`console.log('tap (%d, %d)', x, y)`). `console.setGlobalLogConfig({...})` writes to a log file (keys: only documented ones, unknown keys throw RangeError). Prefer one short `console.log` per step so the debug console tells the story of the run.

## timers

`setTimeout`, `setInterval`, `setImmediate`, `clear*`, `keepAlive()`, `loop()`. The run ends when no timers or pending work remain. `sleep(ms)` for plain waiting.

## promise and flow

- `Promise` is available (`then/catch/finally/all/race`). `await()` and `delay()` can suspend the top level script (continuation mode).
- `flow` is a chainable async helper: `flow.wait`, `waitUntil`, `waitWhile`, `within`, `waitForVisible`, `waitForHidden`, `waitForGone`, `waitForStable`, `waitForActivity`, `waitForPackage`, `waitThenClick`, `clickWait`, `repeatUntil`, `retry`, `timeout`, `race`, `any`, `all`, `flow.of(v).then(...)`, and chain actions `click`, `longClick`, `setText`, `back`, `home`, `swipe`, `gesture`.

## device

`device` (and `$device`): read-only properties `width`, `height` (portrait base), `rotation`, `orientation`, `density`, `sdkInt`, `model`, `brand`, `manufacturer`, `product`, `board`, `release`, `fingerprint`, `serial`, `marketName`.
Functions: `summary()`, `digest()`, `getSerial()`, `getAndroidId()`, `isScreenOn()`, `isScreenOff()`, `wakeUp()`, `wakeUpIfNeeded()`, `keepScreenOn(ms)`, `keepAwake(ms)`, `cancelKeepingAwake()`, `getRotation()`, `isScreenPortrait()`, `isScreenLandscape()`, `getBrightness()`, `setBrightness(v)`, `getBrightnessMode()`, `setBrightnessMode(v)`, `getMusicVolume()`, `setMusicVolume(v)` (also Notification and Alarm, plus `get...MaxVolume`), `getBattery()`, `isCharging()`, `getTotalMem()`, `getAvailMem()`, `vibrate(ms | pattern)`, `cancelVibration()`, `getIpAddress()`, `getIpv6Address()`, `getGatewayAddress()`, `isWifiAvailable()`, `getMacAddress()`, `isManufacturer(name)`, `device.manufacturers.isXiaomi()` etc., pointer location helpers. `device.imei`, `getIMEI()` and `getSharedDeviceId()` are null. Functions validate their arguments strictly and throw TypeError / RangeError.

## app

`app.launch(packageNameOrAlias)`, `launchPackage`, `launchApp(appName)`, `getPackageName(appName)`, `getAppName(package)`, `isInstalled(package)`, `kill(package)`, `uninstall(package)`, `launchSettings`, `openAppSetting(package)`, `getAppByAlias('wechat' | 'qq' | 'chrome' | 'alipay' | 'taobao' | 'bilibili' ...)` (lower case aliases), `getInstalledApps`, `getInstalledPackages`, `getApkInfo(path)`, `intent`, `startActivity({action, data, packageName, className, extras})`, `startService`, `sendBroadcast`, `sendEmail`, `openUrl`, `viewFile`, `editFile`. Global shortcuts exist for the first group (`launch`, `launchApp`, `getPackageName`, `getAppName`, `isInstalled`, `kill`, ...). `app.launch(...)` returns false when the app is missing: check it and throw a clear error.

## shell

`shell(command)` returns a ShellResult with `code`, `result` (stdout) and `error` (stderr). Also `shell.execCommand`, `shell.spawn(cmd)` (event emitter: `output`, `errorOutput`, `exit`), `shell.kill`, `shell.currentPackage()`, `shell.currentActivity()`, `shell.isRootAvailable()`. Global input helpers: `Home()`, `Back()`, `Menu()`, `Up()`, `Down()`, `Left()`, `Right()`, `OK()`, `VolumeUp()`, `VolumeDown()`, `Tap(x, y)`, `Swipe(x1, y1, x2, y2, ms?)`, `Text(s)`, `KeyCode(codeOrName)`, `Screencap`. The process runs as the shell user, not root.

## automator and selector

- Gesture and global action functions are globals: `click(x, y)`, `longClick(x, y)`, `swipe(x1, y1, x2, y2, durationMs)`, `press(x, y, durationMs)`, `gesture(durationMs, [x, y], [x, y] ...)`, `gestures(...strokes)` (concurrent multi-finger; each stroke is `[delay?, duration, ...points]`), `home()`, `back()`, `recents()`, `notifications()`, `quickSettings()`, `scrollDown()`, `scrollUp()`, `setText(text)` / `input(text)` (text-only; index overloads return false). They return booleans. Touch goes through `InputManager.injectInputEvent`, not an AccessibilityService APK.
- On `automator` only: `lockScreen()`, `headsethook()` / `headsetHook()`, `dismissNotificationShade()`, `switchToInputMethod(pkgOrId)`, `switchToInputMethodWithId(id)`, `captureScreen()`, `isServiceRunning()` (always true), `ensureService()` / `waitForService(timeout?)` (no-ops).
- Not available: `powerDialog`, `splitScreen`, `RootAutomator`, accessibility-button GlobalActions, AutoJs6 toolkit (`smartClick`, `waitForToast`, ...). Selector / `UiObject` node actions (`click('确定')`, `text(...).findOnce()`) are not wired yet — prefer coordinates or image/OCR.
- `currentPackage()` and `currentActivity()` exist (via shell dumpsys).

## images and screen capture

- `images.captureScreen()` / global `captureScreen()` returns an ImageWrapper (`width`, `height`, `pixel(x, y)`, `clone()`, `recycle()`, `saveTo(path)`). No permission dialog: `images.requestScreenCapture()` simply returns true. Call `images.stopScreenCapture()` at the end when you started it. Recycle images you no longer need in loops.
- I/O: `images.read(path)` (null when missing), `save(img, path, format?, quality?)`, `fromBase64`, `toBase64`, `fromBytes`, `toBytes`, `getSize`, `clip(img, x, y, w, h)`, `resize(img, [w, h], interpolation?)`, `scale`, `rotate`, `flip`, `concat`, `invert`, `grayscale`, `threshold`, `adaptiveThreshold`, `inRange`, `blur`, `medianBlur`, `gaussianBlur`, `getMeanColor`.
- Colors: `images.pixel(img, x, y)`, `findColor(img, color, {region: [x, y, w, h], threshold})` returns `{x, y}` or null, `findColorInRegion`, `findColorEquals`, `findPointsByColor`, `countPointsByColor`, `findMultiColors(img, firstColor, [[dx, dy, color], ...], options)`, `detectsColor(img, color, x, y, threshold?)`. Colors are `'#RRGGBB'` strings, ints, or `colors.*` values.
- Templates: `images.findImage(img, template, {region, threshold, level, scales})` returns `{x, y}` or null; `matchTemplate(img, template, {threshold, max})` returns a result with `first()`, `best()`, `points`, `size`, `sortBy('left-top')`. Template images must already exist as files of the project (a template path is resolved from `files.cwd()`).
- Similarity: `getSimilarity(a, b, {metric})`, `mse`, `ssim`, `psnr`, `ncc`, `isEqual`.
- `colors`: `colors.toHex`, `colors.extract(img, {count, region, step})`, `Color('red')`.

## ocr

`ocr` exists only when the OCR native libraries were pushed (always check `typeof ocr !== 'undefined' && ocr.isAvailable()`). Engine: RapidOCR. Typical use: `ocr.detect(img, {region: [x, y, w, h], scale})` returns the recognized text boxes. `ocr.mlkit` and `ocr.paddle` are not available.

## files

`files.exists`, `isFile`, `isDir`, `read(path)`, `write(path, text)`, `append`, `readBytes`, `writeBytes`, `copy`, `rename`, `move`, `remove`, `removeDir`, `listDir(path)`, `ensureDir('a/b/')` (trailing slash), `createWithDirs`, `join`, `path`, `cwd()`, `getName`, `getExtension`, `open(path, 'r' | 'w' | 'a')` with `readline`, `write`, `writeline`, `close`. Relative paths are relative to `files.cwd()`, the project folder that was copied to the device for this run. That folder is removed when the run ends, so do not keep results there you still need.

## storages, sysprops, memory

`storages.create(name)` gives a key-value store (`put(key, value)` chainable, `get(key, default?)`, `contains(key)`, `remove(key)`, `putSync`); `storages.remove(name)`, `all()`, `names()`. `sysprops(name)` and `sysprops.get / getInt / getBoolean / getAll` read system properties. `memory.snapshot()` reports memory use.

## http

`http.get(url, options)`, `post`, `postJson`, `postMultipart`, `put`, `delete`, `head`, `request`, with `*Async` variants taking a callback. Options: `{headers, contentType, body, timeout}`. A response has `statusCode`, `statusMessage`, `headers` and `body` (`body.string()`, `body.json()`, `body.bytes()`). The device needs network access.

## engines and threads

`engines.myEngine()` (`execArgv`, `setTag/getTag`, `cwd()`, `getId()`), `engines.stopAll()`, `engines.execScript`, `execScriptFile`. `threads.start(fn)`, `threads.pool`, `threads.disposable`, `threads.interrupt` and the global `sync(fn)` exist; keep scripts mostly single threaded and prefer the plain synchronous style.

## util, base64, crypto, nanoid, fmt, mime, cvt, s13n, text helpers

- `base64.encode/decode`, `crypto.digest`, `crypto.encrypt`, `crypto.decrypt`, `crypto.generateKeyPair`, `crypto.toHex`, `crypto.fromHex`, `nanoid()`, `fmt`, `mime`, `cvt`, `pinyin`, `pinyin4j`, `opencc`, `zip`, `mediainfo` (check the exact signatures from their usual AutoJs6 meaning; do not invent members).
- `util.isArray`, `isString`, `isNumber`, `isFunction`, `isDate`, `isError`, ... type checks.

## events and keys

- `events` is an emitter (`on`, `once`, `emit`, `removeListener`); `events.emitter()` creates a new one. Observing touches or keys of the system is not supported.
- `keys` holds key codes and helpers.

## writing guidelines

- Always start with a one line `console.log` of what the script does and which args it uses.
- Read parameters from `engines.myEngine().execArgv` with defaults, never hard-code serials.
- Use `WIDTH` / `HEIGHT` or `cX`/`cY` to compute coordinates from ratios, so the script works on any resolution.
- After each action that can fail, check the result and `throw new Error('clear message')`. Uncaught errors end the run, which the editor shows.
- Add `sleep(...)` after taps and swipes (300 to 800 ms) so the screen can react; use `wait(...)` or `flow.waitUntil(...)` to wait for a condition instead of long fixed sleeps.
- Do not busy loop without `sleep`. Bound every loop (max rounds or deadline) so a test run always ends.
