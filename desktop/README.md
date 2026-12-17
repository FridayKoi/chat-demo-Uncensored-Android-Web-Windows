# DS Chat 桌面壳（Electron）

> 本项目以 Android 端为主，Windows 桌面壳属于附带适配，可能存在未及时处理的问题。

与 Android 壳同构的电脑版套壳：加载仓库根目录 `dist` 构建产物，通过**主进程 HTTP 桥**
发送 API 请求，彻底绕开浏览器 CORS（openminds.one 这类只支持 Responses / 不开 CORS 的
站点可直接使用）。页面通过 `dschat://app` 自定义协议加载，**不启动任何 localhost 服务**。

## 首次使用

```powershell
# 1. 在仓库根目录构建网页产物
pnpm install
pnpm build

# 2. 安装壳依赖（只装一次；已设置 Electron 国内镜像）
cd desktop
$env:ELECTRON_MIRROR = "https://npmmirror.com/mirrors/electron/"
npm install

# 3. 启动
npm start
```

`main.js` 会按顺序寻找 `dist`：`desktop/dist` → `../dist`（仓库根目录），
所以通常不需要复制文件；想固定版本时在 `desktop` 目录执行 `npm run sync` 把根目录 `dist` 复制过来。

## 日常使用

- 启动：`npm start`
- 调试：`F12` 或 `Ctrl+Shift+I` 打开 DevTools；远程调试
  `npx electron . --remote-debugging-port=9222`
- 数据（localStorage / IndexedDB / API Key）存在壳自己的用户目录
  `%APPDATA%\DS Chat`（开发模式与打包版同名；与日常浏览器、手机互不影响），
  关闭重开后会话和设置会保留。便携版 exe 每次自解压到临时目录只是程序文件，
  不影响用户数据目录。自测模式（`DSCHAT_SELFTEST=1`）会改用
  `%TEMP%\dschat-selftest-profile`，不会清空正式数据
- 导出对话：走 Chromium 下载流程，会弹系统“另存为”对话框
- 外部链接（Markdown 里的 URL）交给系统浏览器打开

## 打包成 exe（electron-builder）

```powershell
cd desktop
$env:ELECTRON_MIRROR = "https://npmmirror.com/mirrors/electron/"
$env:ELECTRON_BUILDER_BINARIES_MIRROR = "https://npmmirror.com/mirrors/electron-builder-binaries/"
npm run dist
```

产物在 `desktop/release/`：

- `DS Chat 0.0.1.exe` — 便携版单文件（免安装，双击即用，首次启动要自解压一两秒）
- `DS Chat Setup 0.0.1.exe` — NSIS 安装包（可选安装目录、创建桌面快捷方式）

两者都已内嵌网页构建产物（asar）与图标（`build/icon.ico`，由项目图标经 `build-icon.js` 生成），不需要再依赖仓库根目录的 `dist`。开发版与打包版的数据目录都是 `%APPDATA%\DS Chat`（`productName`）。

首次在本机打包若报 winCodeSign 符号链接错误（非管理员无法创建 symlink），
可用 7za 手动把 `%LOCALAPPDATA%\electron-builder\Cache\winCodeSign\*.7z`
解压到同目录的 `winCodeSign-2.6.0\` 后重试。

## 自测

`DSCHAT_SELFTEST=1 npm start`（Git Bash；PowerShell 用
`$env:DSCHAT_SELFTEST='1'` 后再 `npm start`）会：

1. 弹出窗口，注入指向内置 mock 的测试服务商
2. 依次验证 OpenAI Chat / OpenAI Responses / Anthropic 三条流式链路
3. 清理测试数据，截图到 `%TEMP%\dschat-desktop-selftest.png`，结果同时写到
   `%TEMP%\dschat-desktop-selftest.json`，在 stdout 打印 `[dschat-selftest] {...}`
   后自动退出。打包后的 exe 也可以这样自测
   （`$env:DSCHAT_SELFTEST='1'` 后直接运行 `desktopelease\DS Chat 0.0.1.exe`）。

## 桥契约（与 Android 保持一致）

- 页面 → 壳：`window.DSChatHttp.start(id, url, method, headersJson, body)` / `abort(id)`
- 壳 → 页面：`window.__dscHttpEvent(json)`，事件为
  `{ id, type: 'headers' | 'chunk' | 'end' | 'error', status?, statusText?, headers?, data?(base64), message? }`
- 页面检测到 `window.DSCHAT_DESKTOP === true` 时，所有 `request()` 都走桥
  （`src/services/api/client.ts`），因此 Anthropic / 语音等请求同样没有 CORS

## 已知差异（相对手机壳）

- 无震动（`navigator.vibrate` 桌面上是无操作）
- 无系统状态栏/沉浸式适配；字体缩放仍由页面内的设置控制
- 语音输入依赖麦克风权限，壳内默认放行
