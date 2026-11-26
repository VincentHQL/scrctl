# scrctl

Android 群控桌面应用:Electron + Vue 3 + TypeScript + Tailwind CSS(electron-vite 构建)。
主窗口是设备墙,每台设备一路低规格 scrcpy 视频流,参考 [QtScrcpy](../../QtScrcpy) 的设备墙实现。

## 要求

- Node.js 20.19+ 或 22.12+
- `adb` 在 PATH 里,或者通过 `ADB_PATH` 指定;也会查找 `ANDROID_HOME`、`~/Library/Android/sdk` 等常见位置
- macOS / Windows / Linux

## 开发

```bash
npm install
npm run dev          # 热更新开发
SCRCTL_MOCK=1 npm run dev   # 不接设备,用演示数据调界面
npm run build        # 构建到 out/
npm start            # 运行构建结果
npm run typecheck
npm test             # 协议解析 / 控制消息单元测试
```

## 打包安装包

使用 electron-builder(配置见 `electron-builder.yml`),产物输出到 `dist/`:

```bash
npm run pack          # 只生成未打包的 app 目录,用于快速验证
npm run dist          # 当前平台的默认安装包
npm run dist:mac      # dmg + zip (x64 / arm64)
npm run dist:win      # NSIS 安装程序 + zip (x64)
npm run dist:linux    # AppImage + deb (x64)
```

- 打包脚本固定 `--publish never`,electron-builder 本身不会上传,因此不需要 `GH_TOKEN`(CI 环境下也一样)。
- 一般需要在对应系统上打对应平台的包(macOS 包只能在 macOS 上构建);仓库带有 GitHub Actions
  (`.github/workflows/build.yml`),可在三个平台同时构建。
- 发布流程:先把 `package.json` 的版本号改好并提交,再推送同名 tag,CI 会自动构建三个平台并创建 Release、附上安装包:

  ```bash
  npm version 1.0.1 --no-git-tag-version   # 或手动改 package.json
  git commit -am "release: v1.0.1"
  git tag v1.0.1
  git push origin master v1.0.1
  ```

  tag 与 `package.json` 版本不一致时 CI 会直接失败;带 `-` 的 tag(如 `v1.1.0-beta.1`)会标记为预发布。
  手动触发(workflow_dispatch)只构建、上传 artifact,不创建 Release。
- `scrcpy-server` 会作为额外资源放进安装包;`adb` 不随包分发,仍需用户本机已安装。
- 默认使用 Electron 图标。要自定义,把 `icon.icns`(mac)、`icon.ico`(win)、`icon.png`(linux,512×512 以上)放到 `build/` 目录即可。
- 未签名的 macOS / Windows 包首次打开会被系统拦截;需要正式分发时配置 `CSC_LINK` / `CSC_KEY_PASSWORD`(以及 macOS 公证)。

若 Electron 二进制下载失败,可设置国内镜像后重试:

```bash
export ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/
npm rebuild electron
```

若报 `Cannot read properties of undefined (reading 'whenReady')`,通常是环境变量 `ELECTRON_RUN_AS_NODE=1` 导致,脚本已自动清除。

## 项目结构

```
src/
  main/                 主进程
    index.ts            窗口、IPC
    adb.ts              adb 定位与调用、track-devices(smart socket)
    devices.ts          设备列表与机型属性
    batch.ts            批量 adb 操作(重启、关机、安装、卸载、清理、上传、重连)
    scripts.ts          脚本库:工程和文件读写,保存在 userData/scripts
    queue.ts            并发受限的任务队列
    system.ts           CPU / 内存采样
    scrcpy/
      demux.ts          scrcpy 4.x 视频 socket 协议解析
      control.ts        控制消息序列化
      session.ts        单设备会话:push server -> forward -> 启动 -> 连接
      manager.ts        会话管理、启动并发队列、群控转发
  preload/index.ts      只暴露窄接口 window.scrctl
  shared/               主进程、preload、渲染进程共用的类型和常量
  renderer/src/
    views/              MainView(设备墙)、PopoutView(全尺寸窗口)、BenchView(解码压测)
    components/         Sidebar、GroupItem、Toolbar、DeviceGrid、DeviceTile、StatusBar、对话框、studio(脚本编辑器)
    stores/             Pinia:devices、groups、filters、selection、tasks、sync、ui、system
    services/           h264(WebCodecs 解码)、streams、wall(设备墙策略)、actions、bench
resources/scrcpy-server scrcpy 服务端(版本 4.1,来自 QtScrcpy)
tests/                  单元测试;tests/e2e 里有无需真机的 fake adb
ui/main.html            界面原型(设计稿)
```

## 设备墙策略

对应 QtScrcpy 的 `DeviceTile` / `DeviceGridWidget` / `Dialog`:

- 墙里的流用小规格:`maxSize=640`、`1 Mbps`、`15 fps`(`src/shared/types.ts` 的 `PROFILES`),点击卡片弹出的窗口用 `1280 / 8 Mbps / 60 fps` 的独立流。
- 缩略图 5 fps 重绘,多余的解码帧立即丢弃(`services/wall.ts`)。
- 只有进入视口(`IntersectionObserver`,留 120px 余量)的卡片才解码。离屏、窗口最小化或隐藏时,主进程不再转发该流的数据,解码器销毁;回到视口时重新建解码器,并通过控制通道发 `RESET_VIDEO` 让设备立刻补发配置包和关键帧,避免花屏。
- 流的启动经队列限制并发为 8,批量 adb 任务同样限并发 8(`kMaxConcurrentStarts` / `kMaxConcurrentAdbJobs`)。
- 群控:开启「屏幕同步」后,在弹出窗口里的触摸、按键、粘贴文本会同步到所有已选设备(坐标按比例换算,等同 QtScrcpy 的 `GroupController`)。

## 解码方案结论(PoC)

选方案 A:主进程实现 scrcpy 协议,渲染进程用 WebCodecs `VideoDecoder` 解码后画到 canvas。

没有真机时可以跑合成压测(合成 360x640 / 15fps H.264 流,回放给 N 个解码器,缩略图按 5 fps 重绘):

```bash
SCRCTL_BENCH=20,50,100 npm start
```

Apple Silicon、Electron 35 上的结果(软件解码和硬件解码各跑 8 秒):

| 解码器数量 | 平均 fps | 最低 fps | 错误 | 卡顿帧(>50ms) |
|---|---|---|---|---|
| 20 | 13.7 | 12.9 | 0 | 0 |
| 50 | 13.7 | 12.9 | 0 | 0 |
| 100 | 13.7 | 12.9 | 0 | 0 |

软件和硬件两种模式结果一致:每路都跟上了 15 fps 的输入(统计时间里含起始等待关键帧,所以略低于 15),界面帧间隔平均 8.3 ms,没有卡顿。100 路并发没有触发硬件解码会话上限。因此不需要退到方案 B(FFmpeg 子进程)。墙里的卡片使用软件解码(小分辨率下开销很小,不占硬件会话),弹出窗口使用硬件解码。

这是合成流的结果,真机码流的复杂度更高。接入大量真机后,用 `SCRCTL_BENCH` 的结果对照实际 CPU 占用。

## 不接真机的联调

`tests/e2e/fake-adb.mjs` 模拟 adb server 和 scrcpy server(用 ffmpeg 生成测试画面,走真实的 scrcpy 4.x 线上格式):

```bash
node tests/e2e/fake-adb.mjs serve &       # 监听 5038
ANDROID_ADB_SERVER_PORT=5038 ADB_PATH=$PWD/tests/e2e/adb npm run dev
```

控制消息会以十六进制追加到系统临时目录下 `scrctl-fake/control-<serial>.log`。

## 已知限制

- 任务调度窗口目前是占位页。脚本库可以编辑并保存到本地,脚本运行和 AI 助手尚未接入。
- 分组和设备编号保存在渲染进程的 `localStorage`。
- 屏幕同步只转发到已经有墙流的设备;卸载、清理等 adb 操作不需要流。
