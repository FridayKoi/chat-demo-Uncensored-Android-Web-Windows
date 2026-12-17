# DS Chat (Android)

官方 [chat-demo](https://github.com/deepseek-ai/chat-demo) 的原生 WebView 壳。

网页资源全部打包在 APK 内，离线加载；不需要域名，也不需要电脑常驻 localhost。页面源固定为
`https://appassets.androidplatform.net/assets/public/index.html`，是一个正常的 HTTPS 安全上下文，
`fetch`、SSE 流式、IndexedDB、localStorage 都按浏览器行为工作；`api.deepseek.com` 的 CORS 预检已确认放行该源。

## 平台支持

- **Android（主力）**：主要开发与测试目标，功能与问题优先处理。
- **Web**：附带适配，可能存在较明显的问题且不一定能及时处理。
- **Windows（Electron 壳）**：附带适配，可能存在较明显的问题且不一定能及时处理。

## 目录

- `app/src/main/assets/public/` — chat-demo 的 `dist` 产物（4.6 MB）
- `app/src/main/java/com/fridayc/ds_chat/MainActivity.kt` — WebView、资源加载、主题同步、返回键、
  文件选择器、麦克风权限、导出 zip 的原生保存桥
- `app/build/outputs/apk/debug/app-debug.apk` — 调试包（开 WebView 调试，便于排查）
- `app/build/outputs/apk/release/app-release.apk` — 用项目根目录 `keystore.properties`
  指向的正式 keystore 签名的 release 包；与 debug 包签名不同，覆盖安装前需先卸载旧包（会清除应用数据）

## chat-demo 侧定制

源码：仓库根目录（chat-demo 结构，DeepSeek 官方 chat-demo 的修改版）

1. `src/services/settings.ts` — 新增 `thinkingEffort`、`fontScale`、`systemPrompts` / `activeSystemPromptId`；
   旧版单一 `chat-demo:system-prompt` 首次启动自动迁移成「默认」提示词。
2. `src/services/chat/store.ts` — 请求 `system` 优先取对话覆盖的提示词，其次全局默认，最后内置身份
   `你是DeepSeek，由深度求索公司创造的AI`；深度思考开启且档位不是默认时发送 `output_config.effort`。
3. `src/components/settings/SettingsDialog.tsx` — 移动端设置改为 DS App 风格的分组卡片
   （应用 / 语音 / 数据），服务商与系统提示词进入二级页；桌面端保留标签页；导出优先调用原生保存桥。
4. `src/i18n/zh.ts`、`src/i18n/en.ts`、`src/components/settings/Settings.module.css` — 对应文案与样式。
5. 应用名与页面标题改为 `DS Chat`。
6. `src/services/chat/reply.ts`、`describe.ts`、`components/messages/AssistantMessage.tsx`、
   `history/toLocal.ts`、`history/toArchive.ts` — 拒答时不再由客户端删除已经流式输出的思考/正文；
   保留内容，只在回答下方用等宽小框原样打印 `stop_reason` / `stop_details` 或 HTTP 状态码。
   不再主动发送 `safety_check`，是否拒答由服务端默认策略决定。
7. 移动端设置改为独立全屏页：`SettingsDialog.tsx` + `Settings.module.css` 里的 `.page` / `.pageHeader`；
   返回箭头关闭页面，不再显示底部弹层和遮罩。URL 用 `#settings` 记一条历史记录，
   Android 返回键和浏览器返回都会先关设置页，而不是直接退出 App。桌面宽度仍保留原来的居中弹窗。
8. 页面转场动画（官方 demo 本身没有页面转场，这是我们的定制）：设置页 220ms 右滑淡入、
   180ms 右滑淡出；移动端侧栏 220ms 左滑进入、180ms 左滑退出；桌面设置弹窗 180ms 缩放淡入、
   160ms 淡出。关闭时先保留 DOM 播放退场动画再卸载，并遵守 `prefers-reduced-motion: reduce`。
9. 移动端侧栏手势不再限制左边缘：`src/components/sider/useEdgeSwipe.ts` 在页面任意位置
   向右滑打开、向左滑收起；拖动过程中 `progress` 连续跟随手指（主内容、抽屉、遮罩同步移动），
   松手后按 50% 位置或 250ms 内 ≥32px 的快速轻扫吸附，拖动中直接更新状态而不依赖 rAF。
   输入框、文字选择、可横向滚动容器、设置页/Modal/搜索面板打开时放弃手势。
   Android 手势导航最左侧的返回区仍归系统，贴着屏幕边缘起手可能触发返回；从任意位置横滑即可。
10. 侧栏推动层级：打开时主内容 `translateX(抽屉宽度) scale(0.96)`、16px 圆角与左侧阴影，
   抽屉自身带右侧阴影，遮罩变为 32% 黑色的淡入；关闭时主内容同步回位、遮罩淡出。
   这比纯覆盖式抽屉多了一层空间关系（`App.module.css` + `Sider.module.css`）。
11. 真机适配：`src/index.html` 增加 `viewport-fit=cover`；`MainActivity` 去掉系统栏内边距，
   改为 WebView 铺满 + `imePadding`，由页面用 `env(safe-area-inset-*)` 自己吃状态栏/导航栏安全区；
   移动端顶栏从 12dp 上边距收紧到 4dp。输入框底部两个开关在放不下完整文案时不再折叠成纯图标，
   而是显示「思考 / 搜索」短标签（`ChatInput.tsx` + `ChatInput.module.css`）。
12. 返回键逐层收起：`App.tsx` 注册 `window.__dshHandleBack`，`MainActivity` 的返回回调先调用它，
   只有页面返回 `false` 才走 WebView 历史或退出。顺序是：
   用量/压缩等 Modal（Escape）→ 侧栏会话菜单 → 设置页 → 侧栏多选 → 移动端侧栏 →
   会话内搜索 → 网页搜索面板 → 当前会话回到「新对话」→ 退出 App。
13. 不再每次启动都自动弹设置页：没有 API Key 时欢迎页显示「还没有配置 API Key，点此设置」，
    发送、上传、语音、编辑消息等真正需要 Key 的操作仍会调用 `ensureApiKey()` 打开设置。
14. 设置页新增「服务商」分组：可保存多个服务商，每张卡片可切换「使用中」、编辑、删除，
    或点「测试连接」发送一条最小 chat 请求。服务商编辑是独立二级页，支持：
    - 协议切换：Anthropic 兼容 / OpenAI 兼容；切换协议不会改写已填的地址或模型
    - API 基址、模型、上下文窗口（tokens）、Key、连接测试
    - 上下文窗口可选；填了之后用量面板才能显示上下文占用率，留空显示「未配置」
    - 地址规范化：省略协议头时本机/内网补 `http`、其它补 `https`，去掉末尾斜杠；
      保存或测试时校验必须是有 host 的 http(s) 地址。地址、模型留空时按协议补默认值
      （Anthropic → DeepSeek `/anthropic/v1` + `deepseek-flash`；OpenAI → `api.openai.com/v1` + `gpt-4o-mini`）
    内置 DeepSeek 官方服务商是常驻项，不能删除；协议固定为 Anthropic，因为官方 chat-demo
    本身就是按 DeepSeek 的 Anthropic 兼容端点写的（`/anthropic/v1/messages` + 扩展工具、
    `deepseek_web_search`、`output_config`、`/files` 等扩展），OpenAI Chat Completions 没有这些字段。
    Anthropic 协议仍按 DeepSeek 兼容扩展发送；OpenAI 协议走 `{base}/chat/completions`，
    支持文本聊天以及图片（PNG/JPEG/WebP/GIF）和 txt/md 等文本附件；PDF/Word/PPT/Excel
    文档不支持。联网搜索与语音接口不受当前模型影响，见第 22 条。
    `reasoning_effort` 只对 deepseek 系模型发送。旧版 `apiOrigin` 会迁移成完整 `apiBase`（补 `/anthropic/v1`）。
15. 彻底移除 `latest_reminder` 日期/位置提醒：请求不再生成或插入日期、星期、地区、Web、语言快照；
    设置页删除「日期与位置提醒」和「位置信息」，并删除 `latestReminder.ts`、`location.ts`、
    `locationData.ts`。旧会话数据里残留的快照字段不会再进入请求。
16. 思考强度：点击「深度思考」不再直接开关，而是在按钮上方弹出按钮级浮窗，内含开关和
    3 档滑杆「低 / 高 / 最高」，对应官方有效档位 low/high/max；开启思考时发送
    `output_config.effort`（默认 high），关闭思考时不发送。官方 7 个名字里的
    minimal 折叠到 low，medium/xhigh 折叠到 high，ultra 折叠到 max，因此 UI 只保留有效三档。
    浮窗是 `role=dialog` 的 portal，Android 返回键会先收起它，而不是退出页面。
17. 字体大小：设置 → 应用 → 字体大小进入独立二级页，上方实时预览，底部是「跟随系统」开关和
    7 档滑杆（最小 / 小 / 标准 / 大 / 特大 / 超大 / 最大），倍率为
    0.8 / 0.9 / 1.0 / 1.06 / 1.12 / 1.18 / 1.24（高档位收紧，旧版 1.3/1.4 基本用不到）。
    通过 CSS `zoom` 缩放整页；`useMobileViewport` 会把视口高度除以 zoom，
    修复调小字体后底部输入框上移、调大后下移的问题。
    对话正文/用户气泡/编辑框的字号为 14px/22px（UI 标签 14px），
    放大档位下对话只比界面厚一档，不会明显偏大。选择写入 localStorage。
18. 多份系统提示词：设置 → 系统提示词可新增、编辑、删除命名提示词，并指定一份为全局默认；
    新增/编辑提示词进入独立二级页，不再在列表内嵌表单。会话页顶栏的提示词按钮，或侧栏会话菜单的
    「本对话提示词」，可为单个对话覆盖，选「跟随全局默认」恢复。对话覆盖保存在
    `Session.systemPromptId` 并持久化。
19. 思考块自动展开/收起与动画：设置 → 个性化提供「思考自动展开」「思考自动收起」两个开关；
    生成中按设置自动展开，超过 180px 后在块内滚动并跟随最新内容，用户上滑后停止跟随；
    回答开始后按设置自动收起。手动点击标题用 `grid-template-rows` 过渡展开/收起，箭头旋转。
    移动端设置二级页增加前进/返回的滑入滑出动画，Android 返回键先回上一级再退出；
    下拉菜单与按钮浮窗也有进入/退出动画。
20. 手机输入法回车键改为插入换行，发送只通过右下角发送按钮；桌面端 Enter 仍发送，
    Shift+Enter 换行。输入框设置 `enterKeyHint=enter`，避免 Android 输入法把回车显示成发送。
21. OpenAI 协议请求走原生 HTTP 桥：WebView 的 `fetch` 会做 CORS 预检，火山方舟等服务的
    `Access-Control-Allow-Headers` 不包含 `Authorization`，带 Key 的请求在浏览器层直接
    `Failed to fetch`（Solme 这类原生 App 没有 CORS，所以同样的 URL 能通）。
    页面通过 `window.DSChatHttp` 把请求交给 `MainActivity` 的 `HttpURLConnection`，分片以
    base64 回传，再在 `nativeHttp.ts` 组装成标准 `Response`，原有 SSE 解析完全复用。
    连接测试也从 `GET /models` 改成实际协议端点上的最小非流式 chat 请求，
    不再依赖服务商是否提供 `/models`；火山方舟 Coding Plan 的
    `https://ark.cn-beijing.volces.com/api/coding/v3` 可直接使用。
    原生桥只给 OpenAI 协议用；DeepSeek 的 Anthropic 端点 CORS 已放行，继续走 WebView fetch。
22. DeepSeek 搜索/语音与当前聊天模型解耦：只要服务商列表里有可用的 DeepSeek 官方服务商
    （Anthropic 协议、`api.deepseek.com`、已填 Key），即使当前模型是 OpenAI 兼容服务商：
    - 语音输入/朗读固定走该 DeepSeek 服务商的 `/v1/tools`（ASR/TTS），不再依赖当前协议；
    - 开启智能搜索时，本地先用 `shouldSearchQuery()` 判断这轮值不值得联网：
      问候、寒暄、闲聊、图片评价（“好看吗”）、写作、翻译、代码、常识解释直接跳过；
      只有明确要求搜索/查询，或包含最新、今天、新闻、价格、天气、版本、发布、实时数据
      等外部信息时，才把 `deepseek_web_search` 交给模型 / 发起搜索预取。抽取
      `web_search_tool_result` 的标题/URL/摘要注入主模型 system prompt。
      小聊与意图判断在 `isClearlySmallTalk()` + `shouldSearchQuery()`，
      DeepSeek 决策器在 `searchWithDeepSeek()`。
    没有可用 DeepSeek 服务商时，搜索和语音入口禁用并提示需要 DeepSeek 官方服务商。
    附件管线见第 23 条。
23. OpenAI 协议附件改用本地管线：选择文件时不调用 DeepSeek Files API，草稿任务标记为
    `local` 直接可发送；发送前从 IndexedDB 读原件：
    - 图片（PNG/JPEG/WebP/GIF）长边缩到 2048，编码成 base64 data URL，放进 `image_url`；
    - txt、md、csv、json、常见代码/配置等文本附件读取原文，拼进 user content；
      单文件上限 20 万字符、全部文本合计 40 万字符，超出会截断并标注；
    - PDF、Word、PPT、Excel 等文档不支持；从 Anthropic 切到 OpenAI 时这类草稿附件会被移除并提示；
    - 历史轮次的本地附件同样从 IndexedDB 读取，导入历史中没有原件的附件跳过。
    切换协议时草稿任务会自动在 `local` 与 DeepSeek 上传之间迁移。
24. 错误详情保留：`ApiError` 记录 `status / code / type / raw`，429、401、402、5xx 仍然显示
    友好文案，但下方新增「查看原始错误」折叠框，原样展示 HTTP 状态、服务商 error code/type/
    message 和原始 JSON；流内错误帧也会保留 code/type 与原始 data。
25. 用量统计：每条 AI 回复的操作栏新增数据库图标，点开底部面板显示：
    - 本轮生成速度（tok/s）、缓存命中率、上下文占用；
    - 主回复的输入（缓存命中/未命中）、缓存写入、输出、合计；
    - 搜索预取单独展开：输入/输出/合计 + 说明「不计入主回复速度，但计入分支累计」，
      再给出「本轮合计」；避免只看到主回复 1.6k、却不知道分支为什么是 19k；
    - 当前分支用 6 个指标格显示总 tokens / 输入 / 输出 / 缓存命中 / 上下文 / 请求数，
      下方再用一行「主请求 2 · 搜索预取 1」和「主请求 2.0k · 搜索预取 17.0k」构成说明。
    百分比小于 1% 时显示 `<1%`，不再四舍五入成 0%。
    `usage.ts` 统一 Anthropic 与 OpenAI 的 usage 口径；服务商配置新增可选「上下文窗口」，
    未配置时占用率显示为未知。搜索预取和压缩摘要的用量也计入会话累计。
26. 手动压缩上下文：用量面板里可把较早对话总结成摘要，保留最近 6 轮；原始消息仍保留，
    截止点显示「以上 N 条消息已压缩为摘要」，可展开摘要或撤销。压缩后请求只发送摘要 +
    截止点之后的消息；摘要请求单独记账，撤销不会抹掉已消耗的 token。
27. 会话内搜索：会话顶栏放大镜打开搜索条，搜索当前分支的用户输入与 AI 正文；
    结果显示角色 + 片段，Enter/Shift+Enter 或上下按钮切换，点击跳转并用 CSS Custom Highlight
    高亮关键词；返回键先关搜索，再退出会话。
28. App 图标：从 DeepSeek 官方站点 favicon 提取鲸鱼标，生成蓝色 #4D6BFE 背景 + 白色鲸鱼的
    adaptive icon（前景 PNG 各密度 + 旧版方形/圆形 WebP），并用同一前景作为 monochrome。
29. 分支会话：只有当前分支最后一条 AI 回复保留「重新生成」；所有 AI 回复的操作栏新增分支图标。
    点击后把当前可见分支复制到该回复为止，生成一个独立的「分支对话」新会话并打开：
    - 原会话完全不变；fork 会复制系统提示词，不复制手动压缩摘要；
    - 消息 id/父子链重新生成，附件沿用同一批本地文件 id，删除任一会话时由
      `sessionSummaries.fileIds` 引用计数决定是否清理原件；
    - 只有截至该 AI 回复的历史，不包含后续消息。
30. 输入框回到最新：消息列表离开底部时，在输入框右上角显示圆形向下按钮；
    点击无条件滚到底部并恢复流式自动跟随；在底部附近时按钮隐藏。
31. 流式手感：Android 原生 HTTP 桥的分片 flush 间隔从 40ms 收紧到 20ms，减少“一批一批跳字”。
    渲染侧再做三件事：
    - 网络增量先进入平滑缓冲，按动画帧逐字铺开（约 60fps，落后越多每帧补得越多），
      流式结束后立即补齐；显示节奏不再跟着网络分包的 8 字/40ms 一跳一跳；
    - 新增文字再做 120ms 透明度渐显：最新片段单独包一层 `ds-stream-fade`，
      更早的片段每 8 段并回稳定文本，段落停止增长 240ms 后整段并回；
      动画 span 数量恒定；流式结束、消息完成后这些包装层全部移除，已完成的消息没有额外 DOM；
    - Markdown 按空行/顶层块增量解析，已完成的块缓存 AST，流式时只重新解析正在增长的尾块；
      代码块在生成阶段显示纯文本并同样渐显，结束后才跑 Prism 高亮；
    - 消息列表把历史消息与最后一条拆开，历史部分用 memo 复用；流式增量不再每帧重新协调上千条消息；
    - 流式跟随时，滚动事件里跳过自己刚写入的 scrollTop，并用 ResizeObserver 缓存的
      scrollHeight/clientHeight 判断贴底，避免每帧多一次强制布局；
      贴底变化改由 ResizeObserver 驱动，Markdown 渲染器不再在 layoutEffect 里同步读高度；
    - 流式跟随滚动改为逐帧缓动逼近底部（每帧补约 22% 剩余距离、单帧最多 6px），
      思考块内部也只在内容增长时缓动，不再每帧空转 rAF；
      非流式状态（切换会话、图片/代码块加载后）直接贴底，底部不会慢慢追；
      大缺口（新消息、大块插入）也直接贴底，只有小增量走缓动；
      滚动容器关闭浏览器默认 scroll anchoring，避免布局变化时被浏览器再跳一下；
    - 每条消息加 `content-visibility: auto`，屏外消息跳过布局与绘制。
    侧滑抽屉的连续进度只驱动抽屉壳与主容器，不再每帧用 React 重渲染整棵会话树。
    调试包会开启 WebView 调试，额外有调试开销；release 包用项目根目录 `keystore.properties`
    指向的正式 keystore 签名（`app/build/outputs/apk/release/app-release.apk`）。正式签名与
    debug keystore 不同，从旧 debug 签名包切换时需先卸载（应用数据会被清除），之后才能覆盖升级。
32. 模型快速切换：配置了多个服务商时，输入框上方显示当前服务商与模型的胶囊按钮
    （协议用圆点颜色区分），点击弹出底部选择面板，点选即切换 `activeProviderId`；
    切换从下一条消息生效，不影响正在生成的回复；面板底部可直达「管理服务商」。
    只有一个服务商时不显示，避免占空间。
33. 手动压缩的请求方式：压缩时调用一次当前模型，把截止点之前的全部历史（以及上一次摘要）
    拼成摘要请求；压缩结果保存在会话上，之后每次请求都把它注入 system prompt，
    并只发送截止点之后的消息，直到重新压缩或撤销。原始消息仍保留在本地，只影响发送给模型的内容。
34. 图片消息与查看器：单张图片按原图比例显示（约 58% 屏宽、50% 屏高，不再强制裁成正方形）。
    点击图片直接展开成覆盖整屏的顶层查看器（黑底 + `contain` 完整图片），
    从缩略图位置原路展开、收起时原路缩回，用同一个 `img` 元素做过渡。
    捏合按“上一次两指间距”增量缩放 1–5 倍，不会一下跳到最大；单指拖动、桌面滚轮、
    双击 1 倍/2.5 倍切换；单击图片稍候收起，点遮罩 / 关闭 / Esc / 返回键立即收起。
    入场用 rAF + 兜底 timer 触发，窗口被遮挡（rAF 停摆）时也能展开；
    位置按 CSS `zoom` 折算，放大字体档位下不会超出屏宽。
35. 联网搜索进一步收紧：本地先用 `shouldSearchQuery()` 判断，只有明确要求联网/查询，
    或问题包含最新、今天、新闻、价格、天气、版本、发布、实时数据等外部信息时才搜索；
    问候、闲聊、图片评价（如“好看吗”）、写作、翻译、代码、常识解释默认不搜索。
    DeepSeek 主模型和 OpenAI 兼容服务商的搜索预取共用这套判断。
    OpenAI 协议搜索预取使用 DeepSeek 决策器；决策请求跟随当前思考开关开启 thinking，
    真正发起搜索时把决策过程的思考块也注入主回复，顺序是“思考 → 搜索 → 继续思考 → 正文”，
    不会再一上来只有网页结果。控制台会输出 `[search] preflight` 诊断（是否搜索、结果数、是否带思考）。
36. 弹窗收起动画：Modal 统一拦截遮罩点击、Esc、关闭按钮，先播放 180ms 收起动画
    （底部弹层下滑淡出、普通弹窗缩放淡出、遮罩淡出）再真正卸载；网页来源侧栏也有
    展开/收起动画，关闭时保留内容快照播放完退场。
37. 分支/重新生成二次确认：AI 回复操作栏的分支图标和“重新生成”都先弹确认框，
    说明会复制到新会话 / 原回复保留为历史版本，确认后才执行；取消或 Esc 不改变会话。
38. 会话列表增强：
    - **置顶**：菜单可置顶/取消置顶，置顶会话固定在列表最上方单独分组，摘要与库都会保存；
      `sameSummary` 会比较 `pinned` / `systemPromptId`，已加载会话的置顶也会即时更新侧栏；
    - **多选**：菜单进入多选模式，底部出现「全选 / 已选 n / 删除 / 完成」操作栏，
      删除走确认弹窗并逐条清理（附件仍按引用计数保护），结束有 toast 汇报；
      返回键先收起多选、抽屉保持打开，再按一次才关抽屉；
    - **拖选**：从任意条目的多选圆圈按住上下滑动，连续选中/取消（首次按下的条目决定
      本次手势方向），滑到列表上下边缘会自动滚动；圆圈触控范围向外扩 8px；
    - **长按菜单**：会话条目长按 450ms（移动超过 10px 取消）直接唤起与「…」相同的菜单，
      右键 / 安卓 contextmenu 同样支持；长按计时器和 contextmenu 都只“打开”菜单，
      不会互相 toggle 导致浮窗闪退；长按后的 click 不会误开对话。
39. 侧栏字号固定视觉尺寸：会话条目、分组标题、新对话按钮、设置与多选栏统一用
    `px / var(--ui-zoom)` 计算，字体档位只放大对话内容，侧栏不再跟着变大；
    移动端条目在超大档位下按 14px 视觉尺寸渲染（分组标题 12px），
    多选模式复用设置确认弹窗与既有 Modal 动画。
40. 长用户消息自动折叠：正文实际高度超过 176px（约 7 行）的用户消息默认折叠，
    底部渐隐并在右下角显示圆形展开按钮；点展开后保持当前阅读位置，不会把列表拉到底部，
    展开后的“收起”按钮用 `position: sticky` 吸附在列表可视区底部（与输入框上方的
    “回到最新”按钮左右错开），可随时折叠；短消息不显示按钮；复制与编辑仍使用完整正文。
    判定与样式见 `UserMessage.tsx` 的 `COLLAPSED_BUBBLE_HEIGHT` 和
    `UserMessage.module.css` 的 `.bubbleCollapsed`（两者需保持一致）。
41. Markdown 中文强调修正：引入 `micromark-extension-cjk-friendly`，修复
    `这是**“正文”**。` 这类 `**` 前紧贴中文、内侧紧跟中文标点时被原样输出的问题
    （CommonMark 的 flanking 规则导致）；常规英文强调、行内代码、链接和数学解析不受影响。
42. 导入兼容性与错误提示：精简 v3 归档缺少 `updated_at`、`message_count`、`title` 或
    消息级 `thinking_enabled` / `search_enabled` / `accumulated_token_usage` 时使用默认值，
    `updated_at` 缺失则取最后一条消息时间；导入失败改为显示具体原因（如“文件内容不完整”），
    不再只显示通用失败文案。
43. 键盘视口稳定性：页面不再监听 `visualViewport` 改写 frame 高度/偏移，也不再用全局
    `touchmove` 阻止整页滚动；移动端 frame 用 `calc(100dvh / var(--ui-zoom))` 跟随
    原生 `imePadding` 对 WebView 的实时高度。启动时量一次底部安全区，存成 `--safe-bottom`
    常量（键盘打开时 `env(safe-area-inset-bottom)` 会变成 0，直接用它会让输入框先向下
    跳 20px）；resize 后延迟 400ms 再量，避免读到键盘收起动画中的中间值。
    点击输入框、从输入框切到会话搜索框时，frame 高度只单调收缩一次，输入框平滑上移；
    搜索栏出现时输入框也不会二次回弹。真机上采样到的 padding 全程保持 20px。
44. 新对话提示词：欢迎页输入框上方新增提示词胶囊，发送前即可打开选择器；选择结果暂存在
    新对话草稿里，发送第一条消息创建会话时写入 `session.systemPromptId`，之后与会话级
    提示词一致；「跟随全局默认」使用设置里的默认提示词。
45. 长会话首屏窗口化：进入会话只挂载末尾 8 条消息，滚到顶部附近再按 12 条一批展开，
    展开时记录高度并补偿 scrollTop，阅读位置不跳；历史消息的思考内容在折叠状态下不挂载，
    展开时才解析 Markdown。切换会话、长按菜单、重命名和打开设置不再为上百条消息做全量解析/布局。
46. 会话内搜索：
    - 查询停止输入 120ms 后再扫描，消息正文与 lowerCase 结果按不可变消息对象缓存；
    - 结果从最新消息往前排，常见搜索的第一条命中就在已渲染的末尾窗口里；
    - 点选结果/上下跳转后收起结果面板，不再遮住刚定位的正文；
    - 命中旧消息时只挂载命中前后几条（前 3 后 5）的聚焦窗口，不再为一条旧消息渲染整段历史；
      命中行按 Range 精确滚到视口偏上约 30% 的位置，并在 80/240ms 后按最终布局再校准；
    - 命中折叠的长用户消息会自动展开；聚焦状态下滚到片段底部仍显示「回到最新」，
      点击退出聚焦并回到最新；聚焦时发送新消息会自动关闭搜索并回到最新。
47. 临时 Mock 流式测试（仅当前测试包）：设置里无需添加服务商，模型选择器末端直接有
    「Mock 流式测试（长思考+长正文）」；选中后发送任意消息，本地生成约 5 秒思考 +
    约 18 秒长正文（含标题、列表、代码块、表格），不联网、不消耗真实 token。
    用来反复检查思考区滚动、正文流式、自动贴底、停止生成和 span 回收。
    代码在 `src/services/api/mockStream.ts`；正式发布前移除该文件、`client.ts` 的本地分支、
    `settings.ts` 的临时服务商，以及用户 localStorage 里可能已保存的同名服务商。
48. 输入框底部提示：字号 10px、行高 12px、透明度 0.45，底部安全区再收紧 8px；
    输入框不再被提示顶起太多，底部空白也同步减少。
49. 键盘动画稳定性：启动时额外量出「键盘收起时的整屏高度」存为 `--app-screen-height`；
    图片高度改用这个常量，不再用 `vh`。键盘弹出时历史图片不会跟着缩小、撑动消息列表，
    减少长会话里弹键盘时的重排。`resize` 后仍延迟 400ms 且在有输入焦点时跳过测量。
50. 语音按钮移除：当前 WebView 壳没有可用的系统语音转写入口，麦克风按钮实际是空壳；
    删除 `VoiceButton` / `useVoiceInput` / `Spectrum` / recorder 及原生麦克风权限与授权回调。
51. 附件入口对齐 DS：输入框右侧改为圆形加号，点开底部动作表「拍照 / 相册 / 文件」。
    拍照使用 `capture` 文件输入，原生 `MainActivity` 用 FileProvider + ACTION_IMAGE_CAPTURE
    把照片写进缓存再回传给 WebView；相册走标准 image/* 多选（系统照片选择器）；文件沿用原入口。
    草稿附件里的图片点击即可用同一个 ImageLightbox 放大查看（上传中/失败也看本地原件）。
52. 已发送图片尺寸：单图仍保持原图比例，最大高度从 320px 改为约整屏高度的 26%（对齐 DS），
    最大宽度约 58% 屏宽；竖屏截图不会再把消息撑得过高，横屏/方图仍按比例适配。
53. 图标与新对话鲸鱼：使用用户提供的蓝鲸 PNG，启动器图标生成白色背景的 adaptive foreground
    + 旧版 webp（方形/圆形）；新对话欢迎页在海报问候语上方居中显示抠好的透明鲸鱼。
54. 关键按钮震动：原生桥新增 `DSChatNative.haptic('tap'|'confirm'|'longPress')`，
    走 `performHapticFeedback`。已覆盖：新建对话、发送/停止、加号附件、模型/提示词选择、
    打开会话、会话长按/菜单、打开设置、删除确认。复制、翻页等高频次要操作不震。
55. 会话级模型/思考强度：`Session` 新增 `providerId` 和 `thinkingEffort`，发送、重生成、
    编辑、续写、压缩、fork 都使用本会话的服务商/模型与强度；新对话的选择暂存在草稿，
    创建会话时写入。旧会话首次加载时按最后一条回复的模型推断并固定 provider，避免以后
    改全局默认时被连带切换。全局 `activeProviderId` 仍作为新会话的默认值。
56. 真实模型流式节奏：平滑缓冲的追赶窗口从 10 帧放宽到 14 帧，并在长正文里保留 12 字库存；
    网络一次送来几十字或出现短暂停顿时，屏幕上的显现节奏更均匀。另临时支持
    `mock-stream-burst`（96 字/150ms 突发）用于对比真实中转的分包节奏。
57. 内容跟随：消息列表的 ResizeObserver 区分「视口高度变化」和「内容增高」；滚动层高度
    变化且当前贴底时直接同步 `scrollTop` 到最新，正文自身增高仍保留平滑跟随。
    键盘本身不再改变 WebView 高度（见 62），不会再触发整页重排。
58. 震动细化：深度思考按钮、弹层里的思考开关、联网搜索开关各震一次；思考强度滑条只在
    跨过档位时震一次，不重复触发；原生 `hapticLevel(level, max)` 用 VibrationEffect 的
    amplitude 让最高档明显重于最低档，没有振幅控制时退回系统触感常量。
59. 启动器图标：重新生成自透明鲸鱼，去掉抠图边缘的低透明度发白光晕（RGB 统一为鲸鱼主体
    蓝色，只保留 alpha 过渡）；adaptive foreground 宽度从 70% 收到 58%，按 alpha 质心
    居中，旧版方形/圆形图标同步缩小，不再被启动器圆形遮罩裁到边缘。
60. 深色纯黑：深色模式主背景和侧栏底色从 `#151517` / `#1b1b1c` 改为 `#000000`，
    原生 Compose Surface、状态栏/导航栏底色同步改黑，观感不再发灰。
61. 会话列表排序：旧导入会话的 `pinned` 是 `undefined`，新会话也可能没有该字段，而曾经取消
    置顶的会话是 `false`。原比较器把 `undefined` 和 `false` 当成不同状态，双向都返回 1，
    导致「今天/昨天」分组交替错乱。现在 `toSessionSummary` 统一归一为 boolean，排序按
    `pinned ? 1 : 0` 分档，再按 `updatedAt` 降序，分组恢复单调。
62. 键盘真正逐帧跟随：聊天页不再改 WebView 高度，也不再用 Compose `imePadding`。
    原生用 `WindowInsetsAnimationCompat.Callback.onProgress` 把插值键盘高度换算成 CSS px，
    通过 `window.__dscImeOffset(px)` 写入 `--ime-offset`；会话页的 `contentShift` 只做
    `transform: translate3d(0, -offset, 0)`，消息/输入框整体走合成层，不触发布局。
    顶栏保持固定并盖住滑入的内容；欢迎页内容轻，改用 padding 收缩可视区，鲸鱼和问候语
    仍居中。Activity 默认 `adjustNothing`，避免系统 adjustResize/Pan 把 WebView 再顶一次。
    设置、提示词、搜索等表单输入在 pointerdown 时通过 `DSChatNative.setImeMode(false)` 切回
    `adjustPan`，由系统把窗口顶到输入框；键盘收起后 onEnd 恢复 `adjustNothing`。
    真机采样：会话页键盘开合期间 rAF 稳定 8.3ms，输入框和可见正文的间距全程不变。
63. 思考强度滑条：独立 `EffortSlider`。拖动时完全跟手（无极，不按档吸附），松手后 190ms
    ease-out 吸附到最近档位；点按轨道也先跟手再吸附。轨道是 30px 深色胶囊，填充沿
    蓝→紫→深紫渐变、白色圆角方块旋钮；档位变化时只震一次，强度随档位提高。
64. 服务商 Key：编辑页打开即回填已保存 Key，默认用 `-webkit-text-security: disc` 遮蔽，
    右侧小眼睛切换显示/隐藏。刻意不再使用 `type="password"`，因为 WebView 会把整个窗口
    标成 FLAG_SECURE，导致 Android 截图/录屏全黑；保存逻辑仍支持留空保留原 Key。
65. 服务商输入清洗：API Key 去掉复制带入的空白/换行/零宽字符；模型 id 做 NFKC 全角转
    半角、把 `‐‑‒–—―−－` 等破折号统一成 `-`、去掉空白；API 地址去掉空格/零宽字符并统一
    破折号；上下文窗口全角数字转半角。测试连接和保存前都会把清洗后的值写回输入框，
    输入框失焦时也会即时修正。
66. 单会话导出：会话侧栏的「更多」菜单新增「导出对话」，只打包该会话的完整消息树、
    当前分支和本地图片原件，仍写 `manifest.json` 与 `chat_session_index.json`，生成
    `deepseek_data-日期-标题.zip`，可单独导入；设置里的“导出所有历史对话”保持不变。
67. 思考强度星光流动：填充区的星点改成两倍宽星场，从右侧白色旋钮后方出现、向左滑动
    并从左端淡出，循环无缝；整段跨越大致随档位从 3.6s 缩短到 1.35s，档位越高流得越快。
    速度按已落定档位计算，拖动中只让填充宽度跟手，避免每帧改 animation-duration
    造成星光相位跳动。
68. 会话归档：会话「更多」菜单新增「归档」，归档后从主列表隐藏，侧栏底部出现
    「已归档对话」入口（不显示数量气泡）。点开进入独立归档页，带返回按钮；页面从右侧
    滑入、向右滑出，退出后回到仍然打开的侧栏抽屉。点整行恢复并打开会话，点「恢复」只
    送回主列表。Android 返回键优先关闭归档页。归档状态写入 IndexedDB，重启后保留；
    消息、附件、置顶状态都不受影响，全部导出仍包含归档会话。
69. 分支切换保持阅读位置：切换历史消息的版本时，以被点击的版本选择器为锚点；分支变短
    导致旧窗口不包含该消息时先补窗口；新分支在该消息处结束时补一段临时底部空白，让
    选择器仍停在原来的屏幕高度，不再跳回会话底部。后续内容尺寸变化（图片/代码/字体）
    会继续按锚点校准，用户自己滚动后停止。
70. 长会话上翻加载优化：每批历史消息从 12 条降到 6 条，提前到距顶部 220px 开始加载，
    两批之间至少间隔 140ms，减少快速上翻时连续同步解析 Markdown 造成的掉帧。另修正
    桌面端 `contentShift` 缺 flex/高度约束导致长会话把页面撑高的问题。
71. 回到底部收缩窗口：停在底部约 80ms 后把渲染窗口收缩回末尾 8 条，并贴底；上方已展开
    的历史 DOM 会被卸载，降低之后侧滑抽屉/设置页等操作的布局开销。下次再上翻会按批
    重新加载；点“回到最新”会立即收缩。搜索聚焦、分支锚点或用户正在上翻时不收缩。
72. 停在中间双向收缩：滚动停止约 120ms 后，只保留视口上方 8 条、下方 8 条，其余卸载；
    移除上方消息时用仍保留的首条消息做锚点补偿 scrollTop，移除下方不影响位置。向下
    滚到窗口边缘时每次补 8 条较新消息，补载后 600ms 内不再收缩。因此侧滑抽屉、设置页
    等操作时 DOM 始终维持在视口附近的小规模；再次上翻会重新加载更早消息，这是稳定性
    优先的取舍。用户/AI 消息共用同一分支选择器与锚点逻辑。
73. 深色配色对齐官方 App：主背景/侧栏底色从纯黑改为 `#0F0F0F`，对话页正文与标题文字改为
    柔和浅灰 `#E2E2EA`（侧栏会话标题仍保持接近纯白），原生状态栏/导航栏、Compose Surface、
    WebView 底色同步改成 `#0F0F0F`，不再出现纯黑页面配纯白文字。
74. 侧栏蒙层对齐官方：深色模式拉开侧栏时，对话页覆盖一层 `rgba(44,44,46,0.55)` 的浅灰蒙层，
    透明度跟随抽屉拖动进度连续变化，收起时与抽屉同一条缓动曲线；浅色模式仍用黑色蒙层。
75. 重新生成按钮靠右：最后一条回答的操作行铺满整行，重新生成放到最右端，和官方位置一致。
76. 操作按钮顺序调整：分支按钮与用量按钮交换，顺序变为复制、朗读、分支、用量、重新生成。
77. 操作按钮触感：复制、朗读、用量、分支、重新生成五个按钮点击时都加轻触振动反馈。
78. 长会话滚动稳定性第二轮（替换第 70–72 条里的旧阈值）：消息根节点去掉
    `content-visibility`/`contain-intrinsic-size` 估算，窗口内一律按真实高度布局；
    上翻补载前记录视口首条消息的内容坐标，提交后用内容坐标差补 `scrollTop`，
    不再用“触发时的 scrollTop + scrollHeight 差值”（后者会把触发到提交之间用户
    继续滑动的那一段抵消，实测会跳 60px）。补载历史的同时把下方较新消息裁到
    首条视口消息之后 16 条，长距离上翻时 DOM 不会越滚越大。上翻提前到距顶部
    600px 加载，下翻提前到距窗口底部 1.25 屏补载，离会话末尾只剩 18 条时直接
    全部挂载，避免惯性撞到临时边界停顿。只在向上滚时加载历史、向下滚时补载较新
    消息；停止 240ms 后收缩（上方 10 条、下方 12 条），刚补载后的抑制期结束会
    重新安排收缩。另加逐条消息的 ResizeObserver：图片/字体/代码块晚一步撑高且
    整条消息在视口上方时，按高度差补 `scrollTop`；窗口卸载的消息会 unobserve，
    避免反复翻页积累观察目标。窗口内消息数约 20–30，侧栏抽屉和设置弹层实测
    仍保持 60fps。
79. 配色按官方取色结果重设（不再逐项凑 hex）：
    - 基础色：深色输入框 `#242424`（原 `#2C2C2E`），对话页正文/标题深色 `#E2E2ED`、
      浅色 `#171B23`；浅色输入框/背景保持 `#FFFFFF`，深色背景保持 `#0F0F0F`。
    - 侧栏蒙层改成“主题色冲淡”而不是统一变暗：浅色用 `rgba(255,255,255,0.70)`，
      深色用 `rgba(41,41,41,0.53)`。浅色打开侧栏后背景/输入框仍是白色，文字冲淡到
      约 `#B9BBBD`（官方取色 `#BABBBD`）；深色打开后背景约 `#1D1D1D`、输入框约
      `#272727`、文字约 `#808085`（官方取色 `#1D1D1D`/`#272727`/`#7F8084`）。
      蒙层透明度仍跟随抽屉拖动进度，浅色和深色都不会再出现整页变灰/变黑。
    - 对话页文字颜色变量只作用在 `main`，侧栏标题保持接近纯黑/纯白；取色器测出的
      1–3 级 RGB 差异来自抗锯齿和截图压缩，不再逐级追。
80. 侧栏轮廓对齐官方 App：移动端抽屉宽度改为约 79vw（上限 360px，右侧留一条聊天
    预览）；浅色侧栏底色从 `#F9FAFB` 改为纯白，顶部“开启新对话”改成官方搜索框那种
    无阴影填充（浅色 `#F5F5F5`、深色 `#292929`），移动端去掉分隔竖线。被推开的对话
    卡片圆角从 16px 增加到 40px，洗色蒙层从全屏遮罩移进卡片内部；卡片圆角外露出的
    页面底色与侧栏同色，于是顶部/底部圆角缺口和侧栏在视觉上连成一体，不再是一个
    完整的长方形板子。全屏 mask 只保留点空白关闭的点击层，不再着色；抽屉自身不再
    画右侧阴影，避免那条直线让侧栏看起来像矩形浮层，轮廓交给对话卡片的圆角阴影。
    移动端层级改为“对话卡片在上、侧栏抽屉在下”：卡片向右推开后从抽屉上方滑过，
    圆角缺口露出下层侧栏；点卡片蒙层关闭抽屉，不再用覆盖全屏的 mask 挡住侧栏。
81. 侧滑残影：设置页/设置二级页/搜索面板的侧滑关键帧去掉 `opacity`，只保留
    `translateX`，并在二级页补上不透明页面底色；进场时页面从第一帧就是实心的，
    不会再透出上一层内容，退场时也保持实心滑走。归档页本来就是纯 transform，
    不受影响。
82. 设置侧滑节奏统一：移动端设置页和二级页的进场/退场统一为 0.22s 同一条
    `cubic-bezier(0.22, 1, 0.36, 1)`，并从屏幕边缘整页滑入/滑出（不再是 24px
    小位移），二级页容器加 `overflow: hidden`；二级页的 24px 横向留白从
    `pageMain` 移到二级页自身，页面背景因此铺满整屏、滑动边界能到达屏幕边缘。
    前进时旧页保持不动，只让新页从右侧盖上来；返回时由当前页向右滑走。页面和
    二级页加 `will-change: transform`/`backface-visibility: hidden` 并使用
    `translate3d`，左侧再加 `-18px 0 36px` 投影，避免背景同色时看不出整页宽度。
    关闭页面的卸载延迟同步改为 240ms。
83. 冷启动不再闪「正在加载对话」：没有活动会话时，`initChat` 读取会话列表期间直接
    显示欢迎页，不再先渲染加载状态；只有真正在加载某个会话或初始化失败时才显示
    加载/错误提示。字体档位在 `main.tsx` 首帧之前写入根元素（`zoom`/`--ui-zoom`），
    欢迎页不会先按默认字号排一次再跳成用户字号；欢迎页等鲸鱼图解码后整体 180ms
    渐显，图标、问候语、API 提示和输入框一起出现。
84. 对话滚动回弹：移动端消息滚动层到顶/到底后继续拖动时，消息内容列跟手位移
    （阻尼 0.38、最多 72px），松手用 320ms 带回弹的曲线归位；只作用于消息内容，
    输入框保持不动，横向拖动仍然交给侧栏手势。
85. 蓝底徽标对比度：服务商/系统提示词的「使用中/默认」徽标白字改成
    `--dsw-alias-label-primary-foreground`；浅色主题原本用的
    `brand-primary-invert` 也是蓝色，会出现蓝字叠蓝底看不清。
86. 桌面网页设置编辑页：桌面弹窗原来只渲染左侧导航 + 分组列表，点「添加服务商」
    或铅笔只更新 `page` 状态，界面不切换，表现为点击没反应。现在 `provider-edit`
    / `prompt-edit` 会覆盖右侧内容区显示对应编辑页，弹窗标题同步为添加/编辑，
    顶部提供「返回」回到列表；移动端布局不变。
87. OpenAI 协议支持手动选择接口并自动兼容 Responses（Codex），不单列第三种协议：
    设置页仍只有「Anthropic 兼容 / OpenAI 兼容」两项；选中 OpenAI 后，在表单
    「API 地址」上方新增「OpenAI 接口」单选：`Chat Completions`（默认）和
    `Responses（Codex）`，保存在服务商的 `openaiApi` 字段（缺省按 chat）。
    默认 Chat Completions 先请求 `/chat/completions`；如果服务端明确返回“只支持
    Responses / 不支持 Chat Completions”（例如 openminds.one 的 `gpt-6.1-sol`，
    其 `/chat/completions` 返回 404 `unsupported_endpoint`），自动改用
    `基址/responses` 重发，并记住「基址 + 模型」组合，后续请求直接走
    `/responses`，不再重复 404。手动选 Responses 则所有请求和测试连接都直接走
    `/responses`，不再探测 `/chat/completions`。Responses 请求带 `stream: true`、
    `store: false`、`instructions`（系统提示词）和 `input`（文本消息用字符串，
    图片转 `input_image`，txt/md 附件拼进文本）；开启深度思考时发送
    `reasoning.effort`（low/high/max → low/high/xhigh）与 `summary: "auto"`。
    流式解析 `response.created/in_progress`、`reasoning_summary_text.delta`、
    `output_text.delta`、`output_item.done`、`response.completed/incomplete/failed`
    与 `error`，兼容只在最终项/`response.completed.output` 带内容的中转，并把
    `input_tokens_details.cached_tokens` 映射到缓存命中；测试连接按当前接口选择：
    Chat Completions 失败时同样自动回退 Responses，收到首个 SSE 事件即判定成功并
    断开，不等模型输出完。已有数据里上一版写入的 `protocol: "openai-responses"`
    读取时自动归一成 `openai` + `openaiApi: "responses"`，旧会话的 usage 口径仍按
    OpenAI 统计；附件编码、DeepSeek 搜索预取与模型选择器标识对两种接口保持一致。
88. 思考参数统一映射（Chat Completions）：服务商编辑页新增「思考参数」下拉，
    可选 `自动`（按 baseUrl / 模型名规则判断）、`reasoning_effort`（OpenAI 推理
    模型）、`thinking + reasoning_effort`（DeepSeek）、`enable_thinking`
    （Qwen/通义）、`thinking.type`（GLM/Kimi/Moonshot 等）、`reasoning.effort`
    （OpenRouter）、`不发送`；自动规则：openrouter.ai→OpenRouter，模型含
    deepseek/qwen/glm|zai|kimi|moonshot|minimax，base 含 bigmodel.cn/z.ai，
    模型前缀 o1/o3/o4、gpt-5*、gpt-6*、codex→reasoning_effort，其余默认不发
    （保守）。开启深度思考时按类型发送对应字段（低/高/最大映射为
    low/medium/high，max 在 OpenAI/OpenRouter 收敛到 high）；关闭时对 deepseek/
    thinking 发 `thinking:{type:"disabled"}`、Qwen 发 `enable_thinking:false`、
    OpenRouter 发 `reasoning:{effort:"none"}`，其余省略。另加「额外请求体
    （JSON，选填）」高级项：校验为 JSON 对象后合并进 OpenAI 请求体（Chat 与
    Responses 均生效），model/messages/input/stream 强制保留。运行期窄兜底：
    请求返回 400/422 且错误明确指向思考参数不支持（unsupported/unknown/
    unrecognized/not supported 等）时，自动剥离本次规则写入的字段重试一次，并按
    「base+model(+mode)」缓存，后续不再发送；Responses 的 `reasoning` 被拒时同样
    去掉重试一次并缓存。该缓存仅在本次会话内存中，重启后重新探测一次。
89. 预测性返回手势（全面屏手势）：`AndroidManifest.xml` 打开
    `android:enableOnBackInvokedCallback="true"`，`MainActivity` 的返回回调覆写
    `handleOnBackStarted/Progressed/Cancelled`，把侧滑进度逐帧下发给页面
    （`window.__dscBackStarted(edge)` / `__dscBackProgress(p)` / `__dscBackCancel()` /
    `__dscBackCommit()`），API 34+ 才会收到进度回调，旧系统与三键导航仍走原返回逻辑。
    页面在移动端打开设置页时通过 `DSChatNative.setBackPreview(mode)` 告知壳“可预览”，
    设置首页跟手右滑露出下方会话；设置二级页（服务商/提示词/字体及编辑页）在顶层下面
    渲染一张同构的返回目标页预览层（`previewPage`），整页跟手滑走，松手未过阈值时
    200ms 回弹归位，提交时 160ms 滑出再执行关闭/返回并跳过重复的 React 页面切换动画；
    有 Modal/菜单时返回先关浮层，不做预览；减少动效模式下不做过渡动画。
    侧滑方向跟随手势起点（左边缘向右、右边缘向左）。
90. 关于本应用页面：设置首页新增「关于」分组与「关于本应用」二级页（桌面端设置
    左侧导航同步新增「关于」），展示鲸鱼图标、应用名、构建时写入的版本号（读取
    `index.html` 的 `application-version` meta）、非官方开源说明、特性标签、
    隐私与数据摘要、免责声明、上游 `deepseek-ai/chat-demo` 链接与许可说明。
    开源仓库链接集中在 `src/app/appInfo.ts`：发布前填入 `GITHUB_REPO` 后会额外
    显示 GitHub 仓库 / Releases / Issues / LICENSE 入口，留空时只显示上游项目。
    外部链接 Android 走 WebView 跳转拦截交给系统浏览器，Web/桌面走 `window.open`。

## 原生桥

## 原生桥

页面通过 `window.DSChatNative` 调用：

- `setDark(dark: boolean)` — 页面主题变化时同步状态栏图标与系统栏底色。
- `setImeMode(chat: boolean)` — 聊天输入 `true` 用 `adjustNothing` + 页面 transform；
  设置/搜索等表单 `false` 用系统 `adjustPan`。
- `haptic(kind)` / `hapticLevel(level, max)` — 关键操作触感；滑条档位振幅随 level 增强。
- `setBackPreview(mode)` — 同步当前页面是否有可预览的返回目标（`"none"` 关闭；
  设置页/设置二级页打开时为对应模式），供预测性返回手势决定是否接管进度。
- `beginSave(name)` / `appendSave(base64)` / `endSave()` / `abortSave()` — 把导出的 zip 分片写入
  系统下载目录（API 29+ 走 MediaStore；更低版本退到应用专属下载目录）。

OpenAI 协议的 HTTP 请求通过 `window.DSChatHttp` 调用：

- `start(id, url, method, headersJson, body)` — 原生发起 http(s) 请求；
- `abort(id)` — 中断请求；
- 原生通过 `window.__dscHttpEvent(json)` 回传 `headers / chunk(base64) / end / error`。

## 更新网页资源并重新打包

```powershell
# 在仓库根目录构建网页产物
pnpm install
pnpm build
Remove-Item -Recurse -Force android/app/src/main/assets/public
Copy-Item -Recurse dist android/app/src/main/assets/public

cd android
.\gradlew.bat :app:assembleRelease
```

`app/build.gradle.kts` 从项目根目录的 `keystore.properties` 读取正式签名
（`storeFile` / `storePassword` / `keyAlias` / `keyPassword`，该文件已在 `.gitignore` 中排除）；
缺少这个文件时 release 不签名，只能打 debug 包。产物是
`app/build/outputs/apk/release/app-release.apk`。

在 Android Studio 里直接 Run 也可以；Gradle 会重新打包 assets。

## 注意

- 聊天走当前设置的服务商（默认 `api.deepseek.com`），需要 DeepSeek **平台 API Key** 或兼容服务商的
  Key；网页/App 会员订阅不能直接当 API Key 使用。
- 拒答行为：服务端返回 `stop_reason: refusal` 时，客户端保留已显示的思考与正文，并在末尾显示原始
  `stop_reason` / `stop_details` 小框；不会再替换成“这个问题我暂时无法回答……”的固定文案。
- 客户端不再主动发送 `safety_check`（DeepSeek 服务端仍可能有默认内容检查，拒答行为由服务端决定）；
  内容由 AI 生成，请仔细甄别并合规使用。
- 导入是**追加**：归档里的会话并入本地，已有对话和附件不受影响。会话 id 与本地重复时
  （例如同一份备份导入两次）会生成新的会话 id，两份都保留；附件 id 相同时复用同一份原件，
  删除任一会话仍按摘要的 `fileIds` 引用计数决定是否清理。
- 官方导入器要求条目顺序为
  `manifest.json → 会话 JSON → chat_session_index.json → 图片`，`trim-export.py` 已按此顺序生成。
- 为了侧滑手势，屏幕左侧中段 32dp × 200dp 的系统返回手势会让给 App；这个区域从边缘起手
  不会触发系统返回，而是交给页面判断是否打开侧栏。其他区域仍保留系统返回。
- 原生网络默认只允许 HTTPS；`network_security_config.xml` 仅对 `localhost` / `127.0.0.1`
  放行明文，方便接本机 Ollama、LM Studio 等 OpenAI 兼容服务。
- 导出的 zip 文件名带当天日期，内容与官方导出格式兼容（已做过一次 1094 条消息的导出回读验证）。
