# scrctl

基于 Electron 的桌面应用脚手架。

## 要求

- Node.js 18+
- macOS / Windows / Linux

## 安装

```bash
npm install
```

若 Electron 二进制下载失败，可设置国内镜像后重试：

```bash
export ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/
npm rebuild electron
```

## 运行

```bash
npm start
```

开发模式（等同于 start，后续可扩展热重载）：

```bash
npm run dev
```

若报 `Cannot read properties of undefined (reading 'whenReady')`，通常是环境变量 `ELECTRON_RUN_AS_NODE=1` 导致。启动脚本已自动清除该变量。

## 项目结构

```
src/
  main.js              # Electron 主进程
  preload.js           # 预加载脚本（安全桥接）
  renderer/
    index.html         # 页面入口
    styles.css         # 样式
    renderer.js        # 渲染进程逻辑
```
