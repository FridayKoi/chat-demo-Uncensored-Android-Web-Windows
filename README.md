# DS Chat

<p align="center">
  <a href="https://github.com/FridayKoi/chat-demo-Uncensored-Android-Web-Windows/releases"><img alt="Android primary" src="https://img.shields.io/badge/Android-primary-3DDC84?style=for-the-badge&logo=android&logoColor=white" /></a>
  <img alt="Web secondary" src="https://img.shields.io/badge/Web-secondary-4B6CEF?style=for-the-badge&logo=googlechrome&logoColor=white" />
  <img alt="Windows secondary" src="https://img.shields.io/badge/Windows-secondary-0078D6?style=for-the-badge&logo=windows11&logoColor=white" />
  <a href="https://github.com/FridayKoi/chat-demo-Uncensored-Android-Web-Windows/blob/main/LICENSE"><img alt="License MIT" src="https://img.shields.io/badge/License-MIT-yellow?style=for-the-badge" /></a>
  <a href="https://github.com/FridayKoi/chat-demo-Uncensored-Android-Web-Windows"><img alt="Uncensored prompt controlled" src="https://img.shields.io/badge/Uncensored-prompt_controlled-db2777?style=for-the-badge" /></a>
  <a href="https://github.com/FridayKoi/chat-demo-Uncensored-Android-Web-Windows/releases/latest"><img alt="Latest release" src="https://img.shields.io/github/v/release/FridayKoi/chat-demo-Uncensored-Android-Web-Windows?style=for-the-badge&label=release" /></a>
</p>

基于 DeepSeek 官方开源项目 [chat-demo](https://github.com/deepseek-ai/chat-demo) 修改而来的非官方开源聊天客户端：**Android 端为主**，Web 与 Windows（Electron 壳）为附带适配，尽可能对齐 DeepSeek 官方 App 的简洁风格。

> 非官方项目，与 DeepSeek（深度求索）无关联，也未获其背书。内容由 AI 生成，请仔细甄别并合规使用。

如果这个项目对你有帮助，欢迎到 GitHub 点个 [Star ⭐](https://github.com/FridayKoi/chat-demo-Uncensored-Android-Web-Windows)。

## 平台支持

| 平台 | 支持程度 | 说明 |
| --- | --- | --- |
| **Android** | **主力维护** | 主要开发与测试目标，功能与问题优先处理；包含原生 WebView 壳、输入法跟随、预测性返回手势、文件导入导出、触感反馈等。 |
| Web | 附带适配 | 可直接作为静态站点运行，也可能存在较明显的问题且不一定能及时处理。 |
| Windows | 附带适配 | `desktop/` 下的 Electron 桌面壳，可能存在较明显的问题且不一定能及时处理。 |

## 截图

| 欢迎页 | 侧栏 | 设置 |
| :-: | :-: | :-: |
| <img src="docs/screenshots/01-welcome.png" width="240" alt="欢迎页" /> | <img src="docs/screenshots/02-sidebar.png" width="240" alt="侧栏" /> | <img src="docs/screenshots/03-settings.png" width="240" alt="设置" /> |

| 思考强度 | 关于本应用 | 破甲对话示例 |
| :-: | :-: | :-: |
| <img src="docs/screenshots/04-thinking-effort.png" width="240" alt="思考强度" /> | <img src="docs/screenshots/05-about.png" width="240" alt="关于本应用" /> | <img src="docs/screenshots/06-jailbreak-chat.png" width="240" alt="破甲对话示例" /> |

| 用量统计 | 压缩上下文 |
| :-: | :-: |
| <img src="docs/screenshots/07-usage-stats.png" width="240" alt="用量统计" /> | <img src="docs/screenshots/08-compact-context.png" width="240" alt="压缩上下文" /> |

## 功能

- 简洁的官方风格界面，支持深浅色主题、简体中文 / English、移动端与桌面端布局
- 上下文压缩与用量统计：可把较早消息压缩为摘要并保留最近对话（原始消息仍保留在本地）；内置用量统计面板，显示生成速度（TPS）、缓存命中率、上下文占用、token 明细与请求数
- 历史对话迁移：支持导入 DeepSeek App / 官网导出的 `deepseek_data-*.zip` 对话（`export_format_version: 3`）；支持导出同格式 ZIP，可用于导入 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) 等工具（Harness 的官方导入插件为 `@deepseek-ai/dsh-deepseek-chat-import`，需在插件页手动启用）
- 本地优先：无账号、无后端、无统计埋点；API Key 与聊天数据只保存在本机
- 提示词完全可自定义（仅用于对话，不提供创建/编辑文件、代码执行等 Agent 工具能力）：客户端不内置内容过滤（*无审查版*），也不提供*越狱 / 破甲提示词*；如需使用自行编写的*越狱 / 破甲提示词*，请在「系统提示词」中自行配置，并遵守当地法律及服务商条款；模型输出与内容审核由你配置的服务商决定

<details>
<summary>更多基础聊天功能（点击展开）</summary>

- 多服务商：Anthropic 兼容 / OpenAI 兼容（Chat Completions 与 Responses，自动识别并回退）
- 深度思考、思考强度档位、思考参数自动映射、服务商额外请求体（JSON）
- 联网搜索、链接阅读、附件上传、朗读（TTS）
- Markdown、代码高亮、KaTeX 公式、Mermaid 图表
- 多对话、分支切换、置顶、归档、多选管理、搜索

</details>

## 联网搜索与朗读（TTS）说明

- **智能搜索**（联网搜索 / 读链接）和**朗读（TTS）**固定使用你配置的 **DeepSeek 官方服务商**（`api.deepseek.com`，Anthropic 兼容协议）及其 API Key，**不走当前聊天模型**。本项目没有另外配置独立的搜索或 TTS 服务。
- 因此服务商设置里需要保留一个可用的 DeepSeek 官方服务商并填好 Key；即使你当前用其他 OpenAI / Anthropic 兼容服务商聊天，搜索和朗读也会消耗这个 DeepSeek 官方 Key 的额度。
- 如果只配置了第三方中转或通用 Anthropic 服务商、没有可用的 DeepSeek 官方服务商：智能搜索开关会不可用（按钮提示需要 DeepSeek 官方服务商），朗读会失败。
- 联网搜索是否触发还会按问题内容本地预判（闲聊、代码、写作等不会触发）；用第三方模型聊天时，联网搜索先由 DeepSeek 官方服务商完成，再把结果注入当前对话上下文。
- 朗读使用 DeepSeek `/v1/tools/tts`（音色 `stella` / `tide`），可用性和计费以 DeepSeek 官方规则为准。

## 项目结构

| 路径 | 说明 |
| --- | --- |
| `src/` | Web 前端源码（沿用 chat-demo 结构）；详见 [src/README.md](src/README.md) |
| `src/app/` | 应用入口、主题、视口、关于页链接配置（`appInfo.ts`） |
| `src/components/` | 聊天、输入框、消息、设置、侧栏、Markdown 等界面组件 |
| `src/services/` | API 客户端（多协议/思考参数）、聊天存储、导入导出、语音、附件等 |
| `src/i18n/` | 简体中文 / English 文案 |
| `src/assets/` | Logo 图片 |
| `package.json` / `rspack.config.ts` | Web 构建与依赖配置 |
| `android/` | Android 原生 WebView 壳工程（主力端）；详见 [android/README.md](android/README.md) |
| `android/app/src/main/assets/public/` | 已同步的 Web 构建产物，直接供 Android 打包 |
| `desktop/` | Windows Electron 桌面壳（附带）；详见 [desktop/README.md](desktop/README.md) |
| `desktop/build/` | 桌面图标资源（`icon-src.png` / `icon.ico`） |
| `update.json` | 关于页「检查更新」读取的版本清单；发新版时更新 `versionCode` 和下载/发布链接 |
| `docs/screenshots/` | README 使用的应用截图（透明 PNG） |
| `PRIVACY.md` | 隐私政策 |
| `DISCLAIMER.md` | 免责声明 |
| `NOTICE` | 上游与第三方署名 |
| `LICENSE` | MIT License |

`android/app/src/main/assets/public/` 内已同步一份 Web 构建产物，直接用 Android Studio 打开 `android/` 即可构建；修改 Web 源码后需要重新构建并同步。

## 下载

请前往 [Releases](../../releases) 下载 APK / Windows 安装包。本仓库不提交构建产物。

## 构建

### Web

```sh
pnpm install
pnpm build
```

产物输出到仓库根目录的 `dist/`。

### Android

需要 JDK 25 与 Android SDK。签名配置放在 `android/keystore.properties`（从 `android/keystore.properties.example` 复制填写，该文件不入库）。

```powershell
# 1. 构建 Web 并同步到 Android assets（仓库已附带一份产物，改 Web 后才需要）
pnpm install
pnpm build
Remove-Item -Recurse -Force android/app/src/main/assets/public
Copy-Item -Recurse dist android/app/src/main/assets/public

# 2. 构建 APK
cd android
.\gradlew.bat :app:assembleRelease
```

产物位于 `android/app/build/outputs/apk/release/app-release.apk`。没有 `keystore.properties` 时可以构建 debug 包：`.\gradlew.bat :app:assembleDebug`。

### Windows（Electron 壳）

```powershell
cd desktop
npm install
npm start          # 开发运行，自动读取仓库根目录 dist/
npm run dist       # 打包 portable + NSIS 安装包到 desktop/release/
```

## 版本

- Android：`1.0.0`（versionCode `1`）
- Web / Windows：`0.0.1`

## 文档与声明

- [隐私政策](PRIVACY.md)
- [免责声明](DISCLAIMER.md)
- [开源许可](LICENSE) / [NOTICE](NOTICE)
- [Android 开发与改动说明](android/README.md)
- [Windows 桌面壳说明](desktop/README.md)

## 致谢

- [deepseek-ai/chat-demo](https://github.com/deepseek-ai/chat-demo)（MIT License）— 上游 Web 前端
- Electron、React、rspack 等开源项目及其依赖

作者 GitHub：[FridayKoi](https://github.com/FridayKoi)
