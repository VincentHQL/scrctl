# jsrunner 引擎 API 说明

脚本在 Android 设备上的 `jsrunner` 中运行：这是移植到 shell 进程（`app_process`，uid shell）的 AutoJs6 脚本引擎。语言是 Rhino（约 ES6，解释执行），不是 Node.js，也不是浏览器。下面列出的才是可用接口；未列出的不要使用。

## overview

- 一次运行 = 一个脚本进程。没有 UI：不能弹窗、对话框或悬浮窗。
- 不可用（`typeof` 为 `undefined`）：`ui`、`dialogs`、`floaty`、`toast*`、`getClip`、`isUiThread`、`axios`、`cheerio`、`dayjs`、`i18n`、`pangu`、`console.input`、`console.rawInput`、`app.autojs`、双开相关（`app.launchDual*`）、`images.imread`、`images.cvtColor`、`images.matToImage`、`images.findCircles`、`images.quantize`、`mime.getMimeTypes`。
- 不要使用 Node.js API（`fs`、`path`、`process`、`Buffer`、`import`/`export`、顶层 `await`）。请用 `files`、`console`、`require` 以及 `module.exports` / `exports`。
- 写 Rhino 能理解的普通 ES5/ES6。优先 `var`、`function`，避免冷门语法（可选链、`??`、类字段、BigInt 字面量都不安全）。
- 默认都是同步的。`sleep(ms)` 会阻塞。`setTimeout`/`setInterval` 在未结束前会保持脚本存活。
- 每次运行都会在设备上建一个空的临时目录。`files.cwd()` 是推送到设备的工程目录（按只读意图使用，改动在运行结束后丢弃）。
- 脚本没有 stdin。输出走 `console.log/info/warn/error`，会出现在编辑器的调试控制台。未捕获异常会使运行以退出码 1 结束，并上报消息与堆栈。

## project

- 工程是脚本库中的一个文件夹，内含 `project.json`：
  ```json
  { "id": "my-project", "entry": "src/main.js", "description": "", "args": { "key": "default value" } }
  ```
- `entry` 是实际运行的脚本（经 `Module.runMain`，因此有 `exports` / `module` / `require` / `__filename` / `__dirname`）。测试按钮使用 `project.json` 的 entry；不要指望单独跑 `src/lib/` 下的库文件。
- `args` 是默认参数。任务参数会在顶层覆盖它们。用 `engines.myEngine().execArgv`（对象）读取。设备序列号始终在 `execArgv._serial`。
- 在入口脚本里，`require('src/lib/x')` 从工程根解析；模块内部用相对路径（`require('./x')`、`require('../lib/y')`）。模块用 `module.exports = ...` 或 `exports.name = ...`。
- 库中允许的文件类型：`.js`、`.json`、`.yaml`、`.yml`、`.txt`（每个最大 512 KB）。模板图片不能从编辑器里创建。

## globals

- 标量：`isNullish`、`isJavaObject`、`isInteger`、`isPrimitive`、`isObject`、`isEmptyObject`、`species(x)`（类型名）、`random()`、`random(min, max)`（整数）。
- `wait(condition, limitMs?, intervalMs?, callbacks?)` 同步轮询：返回 true/false（或 `then`/`else` 回调的结果）。
- 状态：`isStopped()`、`isRunning()`、`exit()` 结束脚本、`requiresApi(level)`。
- 屏幕缩放：`WIDTH`、`HEIGHT`（跟随旋转）、`cX(x, base?)`、`cY(y, base?)`、`setScaleBases(baseX, baseY)`（只能设一次）、`setScreenMetrics(w, h)`。
- `runtime`（`runtime.sleep`、`runtime.shell`、`runtime.getProperty/putProperty/removeProperty`）以及模块对象 `util`、`files`、`device`、`app`、`console`、`engines`。
- Java 访问：`java.lang.String`、`android.graphics.Bitmap`、`new File(path)`、`StandardCharsets`、`TimeUnit`、`Locale`、`AtomicLong`、`ReentrantLock`、`ByteArrayOutputStream`、`Intent`、`Build`、`Uri`。

## console

`console.log / info / warn / error / verbose / debug`，支持 `printf` 风格占位（`console.log('tap (%d, %d)', x, y)`）。`console.setGlobalLogConfig({...})` 写日志文件（仅文档中的键，未知键抛 RangeError）。建议每一步打一条简短 `console.log`，方便调试控制台串起运行过程。

## timers

`setTimeout`、`setInterval`、`setImmediate`、`clear*`、`keepAlive()`、`loop()`。没有定时器或待处理工作时运行结束。普通等待用 `sleep(ms)`。

## promise and flow

- 可用 `Promise`（`then/catch/finally/all/race`）。`await()` 与 `delay()` 可挂起顶层脚本（continuation 模式）。
- `flow` 是可链式的异步助手：`flow.wait`、`waitUntil`、`waitWhile`、`within`、`waitForVisible`、`waitForHidden`、`waitForGone`、`waitForStable`、`waitForActivity`、`waitForPackage`、`waitThenClick`、`clickWait`、`repeatUntil`、`retry`、`timeout`、`race`、`any`、`all`、`flow.of(v).then(...)`，以及链式动作 `click`、`longClick`、`setText`、`back`、`home`、`swipe`、`gesture`。

## device

`device`（以及 `$device`）：只读属性 `width`、`height`（竖屏基准）、`rotation`、`orientation`、`density`、`sdkInt`、`model`、`brand`、`manufacturer`、`product`、`board`、`release`、`fingerprint`、`serial`、`marketName`。
函数：`summary()`、`digest()`、`getSerial()`、`getAndroidId()`、`isScreenOn()`、`isScreenOff()`、`wakeUp()`、`wakeUpIfNeeded()`、`keepScreenOn(ms)`、`keepAwake(ms)`、`cancelKeepingAwake()`、`getRotation()`、`isScreenPortrait()`、`isScreenLandscape()`、`getBrightness()`、`setBrightness(v)`、`getBrightnessMode()`、`setBrightnessMode(v)`、`getMusicVolume()`、`setMusicVolume(v)`（另有 Notification / Alarm 及对应 `get...MaxVolume`）、`getBattery()`、`isCharging()`、`getTotalMem()`、`getAvailMem()`、`vibrate(ms | pattern)`、`cancelVibration()`、`getIpAddress()`、`getIpv6Address()`、`getGatewayAddress()`、`isWifiAvailable()`、`getMacAddress()`、`isManufacturer(name)`、`device.manufacturers.isXiaomi()` 等，以及指针位置相关辅助。`device.imei`、`getIMEI()`、`getSharedDeviceId()` 为 null。函数会严格校验参数，不合规则抛 TypeError / RangeError。

## app

`app.launch(packageNameOrAlias)`、`launchPackage`、`launchApp(appName)`、`getPackageName(appName)`、`getAppName(package)`、`isInstalled(package)`、`kill(package)`、`uninstall(package)`、`launchSettings`、`openAppSetting(package)`、`getAppByAlias('wechat' | 'qq' | 'chrome' | 'alipay' | 'taobao' | 'bilibili' ...)`（小写别名）、`getInstalledApps`、`getInstalledPackages`、`getApkInfo(path)`、`intent`、`startActivity({action, data, packageName, className, extras})`、`startService`、`sendBroadcast`、`sendEmail`、`openUrl`、`viewFile`、`editFile`。第一组有全局快捷方式（`launch`、`launchApp`、`getPackageName`、`getAppName`、`isInstalled`、`kill`、…）。应用不存在时 `app.launch(...)` 返回 false：请检查并抛出清晰错误。

## shell

`shell(command)` 返回带 `code`、`result`（stdout）、`error`（stderr）的 ShellResult。另有 `shell.execCommand`、`shell.spawn(cmd)`（事件：`output`、`errorOutput`、`exit`）、`shell.kill`、`shell.currentPackage()`、`shell.currentActivity()`、`shell.isRootAvailable()`。全局输入助手：`Home()`、`Back()`、`Menu()`、`Up()`、`Down()`、`Left()`、`Right()`、`OK()`、`VolumeUp()`、`VolumeDown()`、`Tap(x, y)`、`Swipe(x1, y1, x2, y2, ms?)`、`Text(s)`、`KeyCode(codeOrName)`、`Screencap`。进程以 shell 用户运行，不是 root。

## automator and selector

- 手势与全局动作是全局函数：`click(x, y)`、`longClick(x, y)`、`swipe(x1, y1, x2, y2, durationMs)`、`press(x, y, durationMs)`、`gesture(durationMs, [x, y], [x, y] ...)`、`gestures(...strokes)`（多指并发；每笔为 `[delay?, duration, ...points]`）、`home()`、`back()`、`recents()`、`notifications()`、`quickSettings()`、`scrollDown()`、`scrollUp()`、`setText(text)` / `input(text)`（仅文本；带索引的重载返回 false）。返回布尔值。触控走 `InputManager.injectInputEvent`，不是 AccessibilityService APK。
- 仅在 `automator` 上：`lockScreen()`、`headsethook()` / `headsetHook()`、`dismissNotificationShade()`、`switchToInputMethod(pkgOrId)`、`switchToInputMethodWithId(id)`、`captureScreen()`、`isServiceRunning()`（恒为 true）、`ensureService()` / `waitForService(timeout?)`（空操作）。
- 不可用：`powerDialog`、`splitScreen`、`RootAutomator`、无障碍按钮 GlobalActions、AutoJs6 工具包（`smartClick`、`waitForToast`、…）。选择器 / `UiObject` 节点动作（`click('确定')`、`text(...).findOnce()`）尚未接入 — 请优先用坐标或图像/OCR。
- `currentPackage()` 与 `currentActivity()` 可用（经 shell dumpsys）。

## images and screen capture

- `images.captureScreen()` / 全局 `captureScreen()` 返回 ImageWrapper（`width`、`height`、`pixel(x, y)`、`clone()`、`recycle()`、`saveTo(path)`）。无权限弹窗：`images.requestScreenCapture()` 直接返回 true。若启动过截屏，结束时调用 `images.stopScreenCapture()`。循环中不再需要的图片请 `recycle`。
- I/O：`images.read(path)`（缺失时为 null）、`save(img, path, format?, quality?)`、`fromBase64`、`toBase64`、`fromBytes`、`toBytes`、`getSize`、`clip(img, x, y, w, h)`、`resize(img, [w, h], interpolation?)`、`scale`、`rotate`、`flip`、`concat`、`invert`、`grayscale`、`threshold`、`adaptiveThreshold`、`inRange`、`blur`、`medianBlur`、`gaussianBlur`、`getMeanColor`。
- 颜色：`images.pixel(img, x, y)`、`findColor(img, color, {region: [x, y, w, h], threshold})` 返回 `{x, y}` 或 null、`findColorInRegion`、`findColorEquals`、`findPointsByColor`、`countPointsByColor`、`findMultiColors(img, firstColor, [[dx, dy, color], ...], options)`、`detectsColor(img, color, x, y, threshold?)`。颜色可以是 `'#RRGGBB'` 字符串、整数或 `colors.*`。
- 模板：`images.findImage(img, template, {region, threshold, level, scales})` 返回 `{x, y}` 或 null；`matchTemplate(img, template, {threshold, max})` 返回带 `first()`、`best()`、`points`、`size`、`sortBy('left-top')` 的结果。模板图须已是工程内文件（路径相对 `files.cwd()` 解析）。
- 相似度：`getSimilarity(a, b, {metric})`、`mse`、`ssim`、`psnr`、`ncc`、`isEqual`。
- `colors`：`colors.toHex`、`colors.extract(img, {count, region, step})`、`Color('red')`。

## ocr

仅在推送了 OCR 原生库时才有 `ocr`（务必检查 `typeof ocr !== 'undefined' && ocr.isAvailable()`）。引擎：RapidOCR。常用：`ocr.detect(img, {region: [x, y, w, h], scale})` 返回识别文字框。`ocr.mlkit` 与 `ocr.paddle` 不可用。

## files

`files.exists`、`isFile`、`isDir`、`read(path)`、`write(path, text)`、`append`、`readBytes`、`writeBytes`、`copy`、`rename`、`move`、`remove`、`removeDir`、`listDir(path)`、`ensureDir('a/b/')`（末尾斜杠）、`createWithDirs`、`join`、`path`、`cwd()`、`getName`、`getExtension`、`open(path, 'r' | 'w' | 'a')`（`readline`、`write`、`writeline`、`close`）。相对路径相对 `files.cwd()`，即本次推到设备上的工程目录。该目录在运行结束后删除，不要把还需要的结果只留在那里。

## storages, sysprops, memory

`storages.create(name)` 得到键值存储（`put(key, value)` 可链式、`get(key, default?)`、`contains(key)`、`remove(key)`、`putSync`）；`storages.remove(name)`、`all()`、`names()`。`sysprops(name)` 以及 `sysprops.get / getInt / getBoolean / getAll` 读系统属性。`memory.snapshot()` 报告内存使用。

## http

`http.get(url, options)`、`post`、`postJson`、`postMultipart`、`put`、`delete`、`head`、`request`，以及带回调的 `*Async` 变体。选项：`{headers, contentType, body, timeout}`。响应含 `statusCode`、`statusMessage`、`headers` 与 `body`（`body.string()`、`body.json()`、`body.bytes()`）。设备需要能上网。

## engines and threads

`engines.myEngine()`（`execArgv`、`setTag/getTag`、`cwd()`、`getId()`）、`engines.stopAll()`、`engines.execScript`、`execScriptFile`。另有 `threads.start(fn)`、`threads.pool`、`threads.disposable`、`threads.interrupt` 与全局 `sync(fn)`；脚本尽量保持单线程，优先普通同步写法。

## util, base64, crypto, nanoid, fmt, mime, cvt, s13n, text helpers

- `base64.encode/decode`、`crypto.digest`、`crypto.encrypt`、`crypto.decrypt`、`crypto.generateKeyPair`、`crypto.toHex`、`crypto.fromHex`、`nanoid()`、`fmt`、`mime`、`cvt`、`pinyin`、`pinyin4j`、`opencc`、`zip`、`mediainfo`（签名按常见 AutoJs6 含义核对，不要臆造成员）。
- `util.isArray`、`isString`、`isNumber`、`isFunction`、`isDate`、`isError` 等类型检查。

## events and keys

- `events` 是事件发射器（`on`、`once`、`emit`、`removeListener`）；`events.emitter()` 可新建一个。不支持观察系统触摸或按键。
- `keys` 保存键码与辅助方法。

## writing guidelines

- 开头用一行 `console.log` 说明脚本做什么、用了哪些参数。
- 从 `engines.myEngine().execArgv` 读参数并给默认值，不要写死序列号。
- 用 `WIDTH` / `HEIGHT` 或 `cX`/`cY` 按比例算坐标，以便适配分辨率。
- 每个可能失败的动作后检查结果，并 `throw new Error('清晰说明')`。未捕获错误会结束运行，编辑器会显示。
- 点击、滑动后加 `sleep(...)`（约 300–800 ms）给界面反应时间；用 `wait(...)` 或 `flow.waitUntil(...)` 等条件，少用过长固定等待。
- 不要无 `sleep` 的忙等。给循环设上限（最大轮数或截止时间），保证测试总能结束。
