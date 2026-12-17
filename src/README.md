# Web 前端源码说明

本目录是 DS Chat 的网页前端（与 Android WebView、Windows Electron 壳共用），基于
[deepseek-ai/chat-demo](https://github.com/deepseek-ai/chat-demo)（MIT）修改而来。

```text
src/
├── main.tsx / index.html     # 页面入口与 HTML 模板
├── assets/                   # Logo 等静态图片
├── app/                      # 应用外壳：App.tsx、主题、视口、关于页配置（appInfo.ts）
├── components/
│   ├── base/                 # 通用控件：Button、Modal、Select、Slider、Switch、图标等
│   ├── chatInput/            # 输入框、服务商/模型选择、思考强度、附件选择
│   ├── files/                # 文件/图片展示
│   ├── markdown/             # Markdown 渲染、代码高亮、公式、Mermaid、流式淡入
│   ├── messages/             # 消息列表、消息项、用量、搜索、图片灯箱
│   ├── search/               # 联网搜索来源/引用展示
│   ├── session/              # 会话视图、欢迎页、移动端顶栏、提示词选择
│   ├── settings/             # 设置弹窗与子页：服务商、提示词、数据、关于、隐私/免责
│   └── sider/                # 侧栏、会话列表、滑动抽屉、归档页
├── i18n/                     # 简体中文 / English 文案
├── services/
│   ├── api/                  # 请求层：Anthropic 兼容、OpenAI Chat/Responses、思考参数、搜索、TTS
│   ├── chat/                 # 会话 store、IndexedDB、流式回复、压缩、备份导入导出
│   ├── markdown/             # Markdown 解析辅助
│   ├── speech/               # 朗读（TTS）播放
│   ├── settings.ts           # 服务商/提示词/主题等设置与本地存储
│   ├── attachments.ts        # 附件处理
│   ├── fileSave.ts           # 导出文件保存（含 Android 原生桥）
│   └── haptics.ts            # 触感反馈
├── types/                    # 类型声明
└── utils/                    # 通用小工具
```

## 运行与构建

在仓库根目录：

```sh
pnpm install
pnpm dev      # http://localhost:8090
pnpm build    # 输出到根目录 dist/
pnpm type     # TypeScript 检查
pnpm lint     # oxlint
```

构建后的 `dist/` 同步到 `android/app/src/main/assets/public/` 供 Android 壳打包；
Windows 桌面壳默认读取仓库根目录的 `dist/`。

## 配置入口

- 关于页的作者/仓库链接：`app/appInfo.ts`
- 服务商、协议、思考参数、系统提示词：`services/settings.ts`
- API 请求与流式解析：`services/api/client.ts`、`services/api/reasoning.ts`
- 会话持久化与回复流程：`services/chat/store.ts`
