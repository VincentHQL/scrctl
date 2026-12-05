# scrctl

<p align="center">
  <img src="build/icon.png" width="128" alt="scrctl 图标">
</p>

在一个桌面窗口里同时查看、操作和管理多台 Android 设备。

scrctl 是一个基于 [scrcpy](https://github.com/Genymobile/scrcpy) 协议的 Android 群控工具,使用 Electron + Vue 3 + TypeScript 开发。它不需要 root,也不需要在设备上安装常驻应用:每台设备通过 adb 临时推送 scrcpy 服务端并建立视频流,在设备墙中实时预览。

![scrctl 主窗口](docs/images/mainwindow.png)

## 主要特性

- **设备墙**:所有设备以卡片形式同屏预览。只解码进入视口的设备,离屏设备自动停止转发和解码。
- **全尺寸投屏**:点击卡片弹出独立窗口,使用 1280 px、8 Mbps、60 fps 的视频流,支持鼠标和键盘操作(方向键、回车、退格、Tab 等也会转发到设备),并提供悬浮菜单。
- **应用列表**:全尺寸窗口的悬浮菜单里可以搜索设备上的应用(可显示系统应用),按页加载并显示应用图标,点击即可在该设备上启动应用。应用列表通过控制通道向设备索取,窗口需要处于投屏状态。
- **无线设备自动重连**:通过 `ip:port` 连接的无线设备掉线后会定时尝试重新连接;无线调试端口变化后会识别为同一台设备,保留原来的编号和分组。用户手动断开的设备不会被自动重连。
- **手机遥控(局域网)**:设备卡片悬停菜单里的二维码可被 `scrctl-android` 扫描。鉴权后 Desktop 只透传 scrcpy 4.x 的 video/control 字节流(双 TCP),手机端自行 demux 与编码触控;同一设备遥控时本机停画(独占)。设置 →「手机遥控 / 局域网」可改端口与主机地址。音频暂未启用。
- **群控**:开启「屏幕同步」后,在一台设备窗口里的触摸、按键和粘贴文本会按比例同步到所有已选设备。
- **批量操作**:重启、关机、安装和卸载 APK、清理应用数据、上传文件、重连离线设备。
- **分组与筛选**:自定义设备分组;按关键词(设备 ID、机型、序列号、连接方式)、系统版本、连接状态筛选;支持大图、紧凑和列表三种视图。
- **脚本库**:浏览、编辑和保存脚本工程,支持 `.js`、`.json`、`.yaml`、`.yml`、`.txt` 文件,编辑器基于 Monaco(VS Code 的编辑器内核)。
- **资源监控**:状态栏实时显示 CPU、内存和网络流量。

## 环境要求

- **Node.js** 20.19+ 或 22.12+(仅开发和源码构建需要)
- **adb**:安装包已内置 adb(Google platform-tools),一般无需额外安装。启动时按以下顺序查找,找到即用:设置里指定的路径 → `ADB_PATH` → `PATH` → `ANDROID_HOME` / `ANDROID_SDK_ROOT` → Homebrew 和 `~/Library/Android/sdk` 等常见位置 → 登录 shell 的 `PATH` → 内置 adb。优先使用系统已有的 adb,避免和其他工具的 adb server 版本不一致而互相重启。实际使用的路径会打印在日志里(`[adb] using ...`)。从源码运行时,如需使用内置 adb,先执行 `npm run fetch:adb`。
- **远程 adb server**:在「设置 → ADB 与底层连接」里填写服务器主机(`-H`)和端口(`-P`),即可使用另一台机器上的 adb server,留空则使用本机。远程机器上需要 `adb kill-server && adb -a nodaemon server start` 让 server 监听所有网卡。保存后立即生效,正在投屏的设备会断开。adb server 没有认证,只在可信网络里使用。也可以用 `ANDROID_ADB_SERVER_ADDRESS` / `ANDROID_ADB_SERVER_PORT` 环境变量设置默认值,设置页里填写的优先。
- **操作系统**:macOS、Windows 或 Linux
- **Android 设备**:开启「开发者选项」和「USB 调试」。部分机型(如小米)还需要开启「USB 调试(安全设置)」,否则无法注入触摸和按键事件,开启后需要重启设备。

## 获取安装包

推送 `v*` 格式的 Git tag 后,GitHub Actions 会自动构建三个平台的安装包并创建 [Release](https://github.com/VincentHQL/scrctl/releases):

| 平台 | 安装包 |
|---|---|
| macOS | `.dmg`、`.zip`(x64 / arm64) |
| Windows | NSIS 安装程序 `.exe`、`.zip`(x64) |
| Linux | `.AppImage`、`.deb`(x64) |

注意:

- 安装包默认未签名。macOS 和 Windows 首次打开时可能被系统拦截,需要手动放行。
- 安装包内置 adb(platform-tools r37.0.3,固定版本并校验 SHA-256,由 `scripts/fetch-platform-tools.mjs` 在打包时下载),系统里找不到 adb 时才会使用。
- **在线升级**:打包后的应用启动时会静默检查 GitHub Releases,也可在「设置 → 关于与更新」里手动检查。Windows / Linux 可在应用内下载并安装;macOS 因未签名只会打开下载页,需手动安装。Release 需附带 electron-updater 的 `latest*.yml`(以及可选的 `.blockmap`),由 CI 与安装包一并上传。

## 从源码运行

```bash
git clone https://github.com/VincentHQL/scrctl.git
cd scrctl
npm install
npm run dev
```

## 使用示例

```bash
# 热更新开发
npm run dev

# 不接真机,使用演示数据调试界面
SCRCTL_MOCK=1 npm run dev

# 构建到 out/,并运行构建产物
npm run build
npm start

# 类型检查和单元测试
npm run typecheck
npm test

# 打包安装包(产物输出到 dist/)
npm run pack          # 只生成未打包的 app 目录,用于快速验证
npm run dist          # 当前平台的默认安装包
npm run dist:mac      # dmg + zip(x64 / arm64)
npm run dist:win      # NSIS 安装程序 + zip(x64)
npm run dist:linux    # AppImage + deb(x64)
```

没有真机时,可以用仓库自带的 fake adb 联调。它模拟 adb server 和 scrcpy 服务端,使用 ffmpeg 生成测试画面,并走真实的 scrcpy 4.x 线上格式:

```bash
node tests/e2e/fake-adb.mjs serve &              # 监听 5038
ANDROID_ADB_SERVER_PORT=5038 ADB_PATH=$PWD/tests/e2e/adb npm run dev
```

控制消息会以十六进制追加到系统临时目录下的 `scrctl-fake/control-<serial>.log`。

## 使用提示

- 设备墙的缩略图使用 640 px、1 Mbps、15 fps 的低规格流,以 5 fps 重绘。点击卡片即可打开全尺寸窗口。
- 应用列表的搜索框输入后会自动刷新结果;滚动到列表末尾附近时加载下一页。图标还没有到达时显示应用名首字母。
- 卡片滚出视口后会停止转发和解码。回到视口时会重建解码器,并通过控制通道请求设备立即补发配置包和关键帧,避免花屏。
- 屏幕同步只会转发到已经有视频流的设备。卸载、清理等 adb 操作不需要视频流。
- 视频流启动和批量 adb 任务各自最多并发 8 个。设备较多时启动会排队,属于正常现象。
- 分组和设备编号保存在渲染进程的 `localStorage` 中。
- 任务调度中心(工具栏「任务管理」)可以新建任务,选择脚本工程、入口文件和 JSON 运行参数,目标设备为某个分组或指定设备,调度方式为手动、一次、间隔、每天。调度、排队、超时、失败重试和运行历史都在主进程里完成,关闭窗口不会中断任务;任务定义和历史保存在 `userData/tasks.json`。
- 任务同时最多运行 8 台设备,超出的显示「排队中」。设备掉线会中止对应的运行。
- 目前没有接入脚本引擎,真机模式下启动任务会被拒绝并提示。用 `SCRCTL_MOCK=1 npm run dev` 可以看到带演示任务和模拟运行的完整界面,演示数据中也包含模拟的应用列表和图标。

## 常见问题

**下载 Electron 失败**

国内网络可以设置镜像后重新构建 Electron:

```bash
export ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/
npm rebuild electron
```

**报错 `Cannot read properties of undefined (reading 'whenReady')`**

通常是环境变量 `ELECTRON_RUN_AS_NODE=1` 导致的。`dev`、`start` 等脚本已经自动清除该变量,如果仍然出现,请检查 shell 环境。

## 设计说明

- **协议**:主进程实现 scrcpy 4.x 的视频 socket 协议解析(`src/main/scrcpy/demux.ts`),通过 `adb forward` 连接设备上的服务端。控制通道回传的消息(应用列表和图标)由 `src/main/scrcpy/deviceMessages.ts` 解析。手机遥控走同一 scrcpy 线格式:Desktop 鉴权后透传裸 video/control socket(`src/main/companion/`),由手机端 demux。
- **解码**:渲染进程使用 WebCodecs `VideoDecoder` 解码,再画到 canvas 上。手机遥控时本机对该设备不解码。
- **设备墙策略**:参考 [QtScrcpy](https://github.com/barry-ran/QtScrcpy) 的 `DeviceTile`、`DeviceGridWidget` 和群控实现。
- **性能**:在 Apple Silicon、Electron 35 上用合成流回放 100 路解码器,每路都能跟上 15 fps 的输入,没有出现卡顿帧。真机码流更复杂,实际占用可以用 `SCRCTL_BENCH=20,50,100 npm start` 对照测试。

### 项目结构

```
src/
  main/                 主进程:窗口、IPC、adb、批量操作、脚本库
    index.ts            窗口与 IPC
    adb.ts              adb 定位与调用、track-devices(smart socket)
    devices.ts          设备列表与机型属性
    batch.ts            批量 adb 操作(重启、关机、安装、卸载、清理、上传、重连)
    scripts.ts          脚本工程读写,保存在 userData/scripts
    queue.ts            并发受限的任务队列
    tasks/              任务调度中心:manager(调度与状态机)、runner(执行接口,含演示用 MockRunner)、store(持久化)、validate、ipc
    system.ts           CPU / 内存采样
    scrcpy/
      demux.ts          scrcpy 4.x 视频 socket 协议解析
      control.ts        控制消息序列化(按键、触摸、文本、启动应用、请求应用列表)
      deviceMessages.ts 控制通道回传消息解析(应用列表、应用图标)
      mockApps.ts       SCRCTL_MOCK 模式的演示应用和图标
      session.ts        单设备会话:push server -> forward -> 启动 -> 连接
      manager.ts        会话管理、启动并发队列、群控转发、应用列表请求
  preload/index.ts      只暴露窄接口 window.scrctl
  shared/               主进程、preload、渲染进程共用的类型和常量
  renderer/src/
    views/              MainView(设备墙)、PopoutView(全尺寸窗口)、ScriptStudioView(脚本编辑器)、TasksView(任务调度中心)、BenchView(解码压测)
    components/         侧边栏、工具栏、设备墙、对话框、studio(脚本编辑器)、tasks(任务调度中心)
    stores/             Pinia 状态:devices、groups、filters、selection、sync、tasks、ui、system 等
    services/           h264(WebCodecs 解码)、streams、wall(设备墙策略)、appList / appPaging(应用列表与分页)、actions、bench
build/                  应用图标 icon.png(electron-builder 据此生成各平台的图标)
resources/scrcpy-server scrcpy 服务端(由仓库内 scrcpy/ 源码构建,包含 scrctl 扩展:应用列表、图标、启动应用)
tests/                  单元测试;tests/e2e 中是无需真机的 fake adb
```

## 已知限制

- 脚本运行和 AI 助手尚未接入。脚本可以编辑并保存到本地,任务调度中心已经能创建、保存和定时触发任务,但真机模式下还不能真正执行脚本。
- 分组和设备编号只保存在渲染进程的 `localStorage` 中。
- 屏幕同步只转发到已经有视频流的设备。
- 安装包未做代码签名和 macOS 公证;因此 macOS 上的在线升级只打开下载页,不会应用内替换安装。

## 维护者:发布新版本

先修改 `package.json` 中的版本号并提交,再推送同名 tag。CI 会检查 tag 与版本号是否一致,不一致会直接失败:

```bash
npm version 1.0.1 --no-git-tag-version   # 或手动修改 package.json
git commit -am "release: v1.0.1"
git tag v1.0.1
git push origin master v1.0.1
```

带 `-` 的 tag(如 `v1.1.0-beta.1`)会被标记为预发布。手动触发 workflow_dispatch 只会构建并上传 artifact,不会创建 Release。应用内更新只跟随正式版(忽略预发布)。

打包时 `electron-builder` 会生成 `latest.yml` / `latest-mac.yml` / `latest-linux.yml`(脚本仍使用 `--publish never`,不会由 builder 上传);CI 在创建 Release 时把这些元数据文件和安装包一起上传,供应用内更新使用。

## 反馈

遇到问题或有功能建议,请到 [Issues](https://github.com/VincentHQL/scrctl/issues) 提交。反馈前请先确认 adb 能识别设备(`adb devices` 显示为 `device`)。

## 致谢

- [scrcpy](https://github.com/Genymobile/scrcpy):Android 投屏与控制的协议和服务端实现。scrctl 与 scrcpy 官方项目无关联。
- [QtScrcpy](https://github.com/barry-ran/QtScrcpy):设备墙和群控策略的参考实现。

## 许可证

MIT(见 `package.json`)
