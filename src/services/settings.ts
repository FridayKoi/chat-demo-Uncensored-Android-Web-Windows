import { create } from 'zustand'
import type { TtsVoice } from './api/speech.js'

export type Locale = 'zh-CN' | 'en-US'

/** 主题偏好；默认跟随系统 */
export type ThemePreference = 'light' | 'dark' | 'system'

/**
 * 思考强度：官方 7 个名字最终只折叠成 low / high / max 三个有效档位，
 * UI 只保留这三档，默认 high。
 */
export type ThinkingEffort = 'low' | 'high' | 'max'

/** 界面缩放档位；system 跟随系统，其余通过 CSS zoom 作用到整个 WebView 页面。 */
export type FontScale =
  | 'system'
  | 'xsmall'
  | 'small'
  | 'standard'
  | 'large'
  | 'xlarge'
  | 'xxlarge'
  | 'xxxlarge'

/** 一份可命名的系统提示词；content 为空时使用内置身份说明。 */
export type SystemPromptPreset = {
  id: string
  name: string
  content: string
}

export type ProviderProtocol = 'anthropic' | 'openai'

/** OpenAI 协议内部可选接口：Chat Completions（默认）或 Responses（Codex）。 */
export type OpenAIWireApi = 'chat' | 'responses'

/**
 * Chat Completions 下的思考参数字段类型：
 * - auto: 按 baseUrl / 模型名自动判断
 * - reasoning_effort: OpenAI 推理模型（o系 / gpt-5+ / codex）
 * - deepseek: thinking + reasoning_effort
 * - qwen: enable_thinking
 * - thinking: thinking.type（GLM / Kimi / Moonshot 等）
 * - openrouter: reasoning: { effort }
 * - none: 不发送
 */
export type ReasoningMode =
  | 'auto'
  | 'reasoning_effort'
  | 'deepseek'
  | 'qwen'
  | 'thinking'
  | 'openrouter'
  | 'none'

export const REASONING_MODES: ReasoningMode[] = [
  'auto',
  'reasoning_effort',
  'deepseek',
  'qwen',
  'thinking',
  'openrouter',
  'none',
]

export const isReasoningMode = (value: unknown): value is ReasoningMode =>
  typeof value === 'string' && (REASONING_MODES as string[]).includes(value)

/** OpenAI 协议：内部自动兼容 Chat Completions 与 Responses 两种接口。 */
export const isOpenAIProtocol = (protocol: ProviderProtocol): boolean => protocol === 'openai'

/** 一个 API 服务商配置；API 地址是该协议的基址，协议决定请求路径。 */
export type Provider = {
  id: string
  name: string
  /** anthropic 走 Messages API；openai 手动选择 Chat Completions 或 Responses */
  protocol: ProviderProtocol
  /** protocol === 'openai' 时的接口偏好；缺省按 chat（遇到只支持 Responses 的站点自动回退） */
  openaiApi?: OpenAIWireApi
  /** Chat Completions 思考参数字段类型；缺省 auto（按模型/中转自动判断） */
  reasoningMode?: ReasoningMode
  /** 高级选项：合并进 OpenAI 请求体的额外 JSON 字段 */
  extraBody?: Record<string, unknown>
  /** 协议基址，例如 https://api.deepseek.com/anthropic/v1 或 https://api.openai.com/v1 */
  apiBase: string
  apiKey: string
  /** 该服务商使用的模型名，例如 deepseek-flash */
  model: string
  /** 上下文窗口（tokens）；留空表示未知，仅影响占用率展示 */
  contextWindow?: number
  /** 内置常驻的 DeepSeek 官方服务商，不能删除 */
  builtin?: boolean
}

export type ProviderInput = Omit<Provider, 'id' | 'builtin'>

const BUILTIN_ORIGIN = __API_ORIGIN__.replace(/\/+$/, '')
export const DEFAULT_API_BASE = `${BUILTIN_ORIGIN}/anthropic/v1`
export const DEFAULT_MODEL = 'deepseek-flash'
export const DEFAULT_CONTEXT_WINDOW = 128_000
export const DEFAULT_OPENAI_API_BASE = 'https://api.openai.com/v1'
export const DEFAULT_OPENAI_MODEL = 'gpt-4o-mini'

/** 未填写时按协议补的默认基址。 */
export const defaultApiBaseFor = (protocol: ProviderProtocol): string =>
  isOpenAIProtocol(protocol) ? DEFAULT_OPENAI_API_BASE : DEFAULT_API_BASE

/** 未填写时按协议补的默认模型。 */
export const defaultModelFor = (protocol: ProviderProtocol): string =>
  isOpenAIProtocol(protocol) ? DEFAULT_OPENAI_MODEL : DEFAULT_MODEL

export const THINKING_EFFORTS: ThinkingEffort[] = ['low', 'high', 'max']

export const FONT_SCALE_FACTOR: Record<FontScale, number> = {
  system: 1,
  xsmall: 0.8,
  small: 0.9,
  standard: 1,
  // 高档位收紧：旧版 1.3/1.4 在手机上界面和对话都过大，几乎没有使用场景。
  large: 1.06,
  xlarge: 1.12,
  xxlarge: 1.18,
  xxxlarge: 1.24,
}

/**
 * 本机设置，存 localStorage：服务商与当前 API Key、语言、主题、朗读音色、
 * 深度思考与智能搜索开关、思考强度、字体大小、系统提示词预设、侧边栏收起状态
 */
type Settings = {
  /** 已保存的服务商；至少保留一个，删除最后一个后为空，可重新添加 */
  providers: Provider[]
  /** 当前使用的服务商 id；为空时取列表第一个 */
  activeProviderId: string
  /** 当前服务商的 Key 镜像，保留给只关心“有没有 Key”的界面读取 */
  apiKey: string | null
  locale: Locale
  themePreference: ThemePreference
  ttsVoice: TtsVoice
  thinking: boolean
  search: boolean
  /** 仅在深度思考开启时发送的官方 effort 档位 */
  thinkingEffort: ThinkingEffort
  /** 生成思考时自动展开思考块 */
  autoExpandThinking: boolean
  /** 开始输出正文后自动收起思考块 */
  autoCollapseThinking: boolean
  /** 整页文字缩放档位 */
  fontScale: FontScale
  /** 可命名的系统提示词预设 */
  systemPrompts: SystemPromptPreset[]
  /** 全局默认使用的提示词 id；为空时取第一份 */
  activeSystemPromptId: string
  siderCollapsed: boolean
}

const KEYS = {
  apiKey: 'chat-demo:api-key',
  providers: 'chat-demo:providers',
  activeProvider: 'chat-demo:active-provider',
  locale: 'chat-demo:locale',
  themePreference: 'chat-demo:theme-preference',
  ttsVoice: 'chat-demo:tts-voice',
  thinking: 'chat-demo:thinking',
  search: 'chat-demo:search',
  thinkingEffort: 'chat-demo:thinking-effort',
  autoExpandThinking: 'chat-demo:auto-expand-thinking',
  autoCollapseThinking: 'chat-demo:auto-collapse-thinking',
  fontScale: 'chat-demo:font-scale',
  systemPrompt: 'chat-demo:system-prompt',
  systemPrompts: 'chat-demo:system-prompts',
  activeSystemPrompt: 'chat-demo:active-system-prompt',
  siderCollapsed: 'chat-demo:sider-collapsed',
} as const

const read = (key: string) => {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}

const write = (key: string, value: string | null) => {
  try {
    if (value === null) {
      localStorage.removeItem(key)
    } else {
      localStorage.setItem(key, value)
    }
  } catch {
    // 存储不可用时只在内存中生效
  }
}

/** 位置选择模式跟随浏览器语言，与应用内选择的界面语言无关。 */
export const isChineseBrowser = (): boolean =>
  (typeof navigator === 'undefined' ? 'zh' : navigator.language).toLowerCase().startsWith('zh')

const PRIVATE_HOST =
  /^(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\]|10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.)/i

/** 零宽字符/BOM：从网页、聊天窗口复制时很常见，肉眼不可见但会让模型名或 Key 失效。 */
const INVISIBLE_CHARS = /[\u200B-\u200D\u2060\uFEFF]/g
/** 各种 Unicode 破折号/连字符，统一成 ASCII `-`（模型名最常见的手误来源）。 */
const DASH_VARIANTS = /[\u2010-\u2015\u2212\uFE63\uFF0D]/g

const normalizeText = (value: string) => value.normalize('NFKC').replace(INVISIBLE_CHARS, '')

/** API Key：去掉复制时带入的换行、空格和零宽字符；Key 本身不应包含空白。 */
export const normalizeApiKey = (value: string): string =>
  normalizeText(value).replace(/\s+/g, '')

/**
 * 模型 id：NFKC 全角转半角、各种破折号统一成 `-`、去掉所有空白。
 * 例：`deepseek－v4.1–flash` → `deepseek-v4.1-flash`。
 */
export const normalizeModelName = (value: string): string =>
  normalizeText(value).replace(DASH_VARIANTS, '-').replace(/\s+/g, '').trim()

/** 服务商显示名：清掉不可见字符，折叠连续空白，保留正常的内部空格。 */
export const normalizeProviderName = (value: string): string =>
  normalizeText(value).replace(/\s+/g, ' ').trim()

/**
 * 规范化协议基址：去掉末尾斜杠，允许用户只填域名。
 * 省略协议头时本机/内网地址补 http（Ollama、LM Studio 等），其它补 https。
 * 复制粘贴带入的空格、换行、全角字符和破折号也会一并清掉。
 */
export const normalizeApiBase = (value: string): string => {
  const trimmed = normalizeText(value)
    .replace(/\s+/g, '')
    .replace(DASH_VARIANTS, '-')
  if (!trimmed) {
    return ''
  }
  // 只有协议头时保留原样，交给 isValidApiBase 判定为无效；
  // 不能先去掉末尾斜杠，否则 "https://" 会变成能解析的 "https://https:"。
  if (/^https?:\/\/+$/i.test(trimmed)) {
    return trimmed
  }
  const normalized = trimmed.replace(/\/+$/, '')
  if (/^https?:\/\//i.test(normalized)) {
    return normalized
  }
  const host = normalized.split(/[/?#]/)[0] ?? ''
  return `${PRIVATE_HOST.test(host) ? 'http' : 'https'}://${normalized}`
}

/** 保存前校验：必须是带 host 的 http(s) 地址，不能有空白字符。 */
export const isValidApiBase = (value: string): boolean => {
  if (!value || /\s/.test(value)) {
    return false
  }
  try {
    const url = new URL(value)
    return (url.protocol === 'http:' || url.protocol === 'https:') && Boolean(url.hostname)
  } catch {
    return false
  }
}

/** 旧版 origin 实际拼的是 /anthropic/v1，迁移成完整基址。 */
const legacyAnthropicBase = (origin: string): string => {
  const base = normalizeApiBase(origin)
  if (!base || base.endsWith('/messages') || base.endsWith('/anthropic/v1') || base.endsWith('/v1')) {
    return base
  }
  return `${base}/anthropic/v1`
}

const createProviderId = (): string =>
  `provider-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`

const createDefaultProvider = (apiKey = ''): Provider => ({
  id: createProviderId(),
  name: isChineseBrowser() ? 'DeepSeek 官方' : 'DeepSeek',
  protocol: 'anthropic',
  apiBase: DEFAULT_API_BASE,
  apiKey: normalizeApiKey(apiKey),
  model: DEFAULT_MODEL,
  contextWindow: DEFAULT_CONTEXT_WINDOW,
  builtin: true,
})

const readProvider = (value: unknown): Provider | null => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return null
  }
  const provider = value as Record<string, unknown>
  if (typeof provider.id !== 'string' || !provider.id.trim()) {
    return null
  }
  const name = typeof provider.name === 'string' ? normalizeProviderName(provider.name) : ''
  if (!name) {
    return null
  }
  // 上一版曾把 Responses 拆成独立协议 openai-responses；统一并回 openai 并记住接口偏好。
  const rawProtocol = provider.protocol
  const legacyResponses = rawProtocol === 'openai-responses'
  const protocol: ProviderProtocol =
    rawProtocol === 'openai' || legacyResponses ? 'openai' : 'anthropic'
  const rawOpenAIApi = provider.openaiApi
  const openaiApi: OpenAIWireApi | undefined =
    protocol === 'openai'
      ? legacyResponses || rawOpenAIApi === 'responses'
        ? 'responses'
        : rawOpenAIApi === 'chat'
          ? 'chat'
          : undefined
      : undefined
  // 新字段 apiBase；旧数据只有 apiOrigin（当时固定拼 /anthropic/v1）
  const rawBase =
    typeof provider.apiBase === 'string'
      ? provider.apiBase
      : typeof provider.apiOrigin === 'string'
        ? provider.apiOrigin
        : ''
  const apiBase =
    typeof provider.apiBase === 'string'
      ? normalizeApiBase(rawBase)
      : legacyAnthropicBase(rawBase)
  if (!apiBase) {
    return null
  }
  const model = typeof provider.model === 'string' ? normalizeModelName(provider.model) : ''
  if (!model) {
    return null
  }
  const rawWindowValue =
    typeof provider.contextWindow === 'string'
      ? normalizeText(provider.contextWindow).replace(/\s+/g, '')
      : provider.contextWindow
  const rawWindow = Number(rawWindowValue)
  const contextWindow =
    Number.isFinite(rawWindow) && rawWindow > 0 ? Math.round(rawWindow) : undefined
  const reasoningMode: ReasoningMode | undefined =
    protocol === 'openai' && isReasoningMode(provider.reasoningMode)
      ? provider.reasoningMode
      : undefined
  const rawExtraBody = provider.extraBody
  const extraBody =
    protocol === 'openai' &&
    rawExtraBody &&
    typeof rawExtraBody === 'object' &&
    !Array.isArray(rawExtraBody)
      ? (rawExtraBody as Record<string, unknown>)
      : undefined
  return {
    id: provider.id,
    name,
    protocol,
    openaiApi,
    reasoningMode,
    extraBody,
    apiBase,
    apiKey: typeof provider.apiKey === 'string' ? normalizeApiKey(provider.apiKey) : '',
    model,
    contextWindow,
    builtin: provider.builtin === true,
  }
}

/** 迁移旧版单一 API Key：没有服务商列表时，把它作为 DeepSeek 官方服务商导入。 */
const initialProviderState = (): {
  providers: Provider[]
  activeProviderId: string
  apiKey: string | null
  needsPersist: boolean
} => {
  let providers: Provider[] | null = null
  let persisted = false
  let migrated = false
  try {
    const raw = read(KEYS.providers)
    if (raw !== null) {
      const parsed: unknown = JSON.parse(raw)
      if (Array.isArray(parsed)) {
        providers = parsed
          .map(readProvider)
          .filter((provider): provider is Provider => provider !== null)
        persisted = providers.length > 0
      }
    }
  } catch {
    providers = null
  }
  if (!providers?.length) {
    providers = [createDefaultProvider(read(KEYS.apiKey) ?? '')]
    persisted = false
  } else if (!providers.some((provider) => provider.builtin)) {
    // 旧数据没有 builtin 标记：列表第一项就是内置常驻服务商，补上标记。
    providers[0] = { ...providers[0], builtin: true }
    migrated = true
  }
  providers = providers.map((provider) => {
    if (provider.builtin && provider.contextWindow === undefined) {
      migrated = true
      return { ...provider, contextWindow: DEFAULT_CONTEXT_WINDOW }
    }
    return provider
  })
  // 清理旧测试包可能写进本地存储的 Mock 流式测试服务商。
  if (providers.some((provider) => provider.id === 'mock-stream-provider')) {
    providers = providers.filter((provider) => provider.id !== 'mock-stream-provider')
    migrated = true
  }
  const savedActive = read(KEYS.activeProvider)
  const active = providers.find((provider) => provider.id === savedActive) ?? providers[0]
  return {
    providers,
    activeProviderId: active?.id ?? '',
    apiKey: active?.apiKey.trim() || null,
    // 首次启动、旧版单 Key 迁移或补 builtin/窗口字段时立刻落盘。
    needsPersist: !persisted || migrated || active?.id !== savedActive,
  }
}

const initialLocale = (): Locale => {
  const saved = read(KEYS.locale)
  if (saved === 'zh-CN' || saved === 'en-US') {
    return saved
  }
  return isChineseBrowser() ? 'zh-CN' : 'en-US'
}

/** 未保存过时跟随系统 */
const initialThemePreference = (): ThemePreference => {
  const saved = read(KEYS.themePreference)
  return saved === 'light' || saved === 'dark' ? saved : 'system'
}

/** 未保存过时使用服务端默认音色 stella（海星） */
const initialTtsVoice = (): TtsVoice => (read(KEYS.ttsVoice) === 'tide' ? 'tide' : 'stella')

const initialThinkingEffort = (): ThinkingEffort => {
  const saved = read(KEYS.thinkingEffort)
  // 旧版 7 档按官方别名折叠到有效三档
  if (saved === 'low' || saved === 'minimal') {
    return 'low'
  }
  if (saved === 'high' || saved === 'medium' || saved === 'xhigh') {
    return 'high'
  }
  if (saved === 'max' || saved === 'ultra') {
    return 'max'
  }
  return 'high'
}

const initialFontScale = (): FontScale => {
  const saved = read(KEYS.fontScale)
  return saved === 'system' ||
    saved === 'xsmall' ||
    saved === 'small' ||
    saved === 'large' ||
    saved === 'xlarge' ||
    saved === 'xxlarge' ||
    saved === 'xxxlarge'
    ? saved
    : 'standard'
}

const createPromptId = (): string =>
  `prompt-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`

const readPrompt = (value: unknown): SystemPromptPreset | null => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return null
  }
  const prompt = value as Record<string, unknown>
  if (typeof prompt.id !== 'string' || !prompt.id.trim()) {
    return null
  }
  if (typeof prompt.name !== 'string' || !prompt.name.trim()) {
    return null
  }
  if (typeof prompt.content !== 'string') {
    return null
  }
  return { id: prompt.id, name: prompt.name.trim(), content: prompt.content }
}

/** 迁移旧版单一系统提示词：没有预设列表时，把它作为「默认」预设导入。 */
const initialPromptState = (): {
  systemPrompts: SystemPromptPreset[]
  activeSystemPromptId: string
  needsPersist: boolean
} => {
  let systemPrompts: SystemPromptPreset[] | null = null
  let persisted = false
  try {
    const raw = read(KEYS.systemPrompts)
    if (raw !== null) {
      const parsed: unknown = JSON.parse(raw)
      if (Array.isArray(parsed)) {
        systemPrompts = parsed
          .map(readPrompt)
          .filter((prompt): prompt is SystemPromptPreset => prompt !== null)
        persisted = systemPrompts.length > 0
      }
    }
  } catch {
    systemPrompts = null
  }
  if (!systemPrompts?.length) {
    systemPrompts = [
      {
        id: createPromptId(),
        name: isChineseBrowser() ? '默认' : 'Default',
        content: read(KEYS.systemPrompt)?.trim() ?? '',
      },
    ]
    persisted = false
  }
  const savedActive = read(KEYS.activeSystemPrompt)
  const active =
    systemPrompts.find((prompt) => prompt.id === savedActive) ?? systemPrompts[0]
  return {
    systemPrompts,
    activeSystemPromptId: active?.id ?? '',
    needsPersist: !persisted || active?.id !== savedActive,
  }
}

const providerState = initialProviderState()
const promptState = initialPromptState()

export const useSettings = create<Settings>(() => ({
  ...providerState,
  ...promptState,
  locale: initialLocale(),
  themePreference: initialThemePreference(),
  ttsVoice: initialTtsVoice(),
  thinking: read(KEYS.thinking) === 'true',
  search: read(KEYS.search) === 'true',
  thinkingEffort: initialThinkingEffort(),
  autoExpandThinking: read(KEYS.autoExpandThinking) !== 'false',
  autoCollapseThinking: read(KEYS.autoCollapseThinking) !== 'false',
  fontScale: initialFontScale(),
  siderCollapsed: read(KEYS.siderCollapsed) === 'true',
}))

if (providerState.needsPersist) {
  write(KEYS.providers, JSON.stringify(providerState.providers))
  write(KEYS.activeProvider, providerState.activeProviderId || null)
}
if (promptState.needsPersist) {
  write(KEYS.systemPrompts, JSON.stringify(promptState.systemPrompts))
  write(KEYS.activeSystemPrompt, promptState.activeSystemPromptId || null)
}

/** 当前服务商：activeProviderId 失效时退到列表第一个。 */
export const getActiveProvider = (): Provider | null => {
  const { providers, activeProviderId } = useSettings.getState()
  return providers.find((provider) => provider.id === activeProviderId) ?? providers[0] ?? null
}

/** 当前协议基址；没有服务商时退回官方默认。 */
export const getApiBase = (): string => getActiveProvider()?.apiBase ?? DEFAULT_API_BASE

/** 当前协议：anthropic 或 openai。 */
export const getProtocol = (): ProviderProtocol => getActiveProvider()?.protocol ?? 'anthropic'

/** 协议对应的对话请求地址（OpenAI 默认先走 Chat Completions）。 */
export const messagesUrlFor = (provider: Provider): string => {
  const base = provider.apiBase.replace(/\/+$/, '')
  if (isOpenAIProtocol(provider.protocol)) {
    if (base.endsWith('/chat/completions')) {
      return base
    }
    if (/\/v\d+$/i.test(base)) {
      return `${base}/chat/completions`
    }
    return `${base}/v1/chat/completions`
  }
  if (base.endsWith('/messages')) {
    return base
  }
  if (base.endsWith('/v1')) {
    return `${base}/messages`
  }
  return `${base}/v1/messages`
}

/** Responses API 地址；OpenAI 协议在 /chat/completions 不受支持时自动改用这里。 */
export const responsesUrlFor = (provider: Provider): string => {
  const base = provider.apiBase.replace(/\/+$/, '')
  if (base.endsWith('/responses')) {
    return base
  }
  if (base.endsWith('/chat/completions')) {
    return `${base.slice(0, -'/chat/completions'.length)}/responses`
  }
  if (/\/v\d+$/i.test(base)) {
    return `${base}/responses`
  }
  return `${base}/v1/responses`
}

/** 协议对应的 /models 地址，用于测试连接。 */
export const modelsUrlFor = (provider: Provider): string => {
  const base = provider.apiBase.replace(/\/+$/, '')
  if (isOpenAIProtocol(provider.protocol)) {
    if (base.endsWith('/models')) {
      return base
    }
    if (/\/v\d+$/i.test(base)) {
      return `${base}/models`
    }
    return `${base}/v1/models`
  }
  // DeepSeek Anthropic 基址是 /anthropic/v1，模型列表在站点根的 /models
  const anthropic = base.match(/^(.*)\/anthropic\/v1$/i)
  if (anthropic) {
    return `${anthropic[1]}/models`
  }
  if (base.endsWith('/models')) {
    return base
  }
  if (/\/v\d+$/i.test(base)) {
    return `${base}/models`
  }
  return `${base}/v1/models`
}

/** DeepSeek 语音等站点级接口的根地址。 */
export const apiOriginFor = (provider: Provider): string => {
  const base = provider.apiBase.replace(/\/+$/, '')
  const anthropic = base.match(/^(.*)\/anthropic\/v\d+$/i)
  if (anthropic) {
    return anthropic[1]
  }
  const versioned = base.match(/^(.*)\/v\d+$/i)
  if (versioned) {
    return versioned[1]
  }
  return base
}

export const toolsBaseUrlFor = (provider: Provider): string =>
  `${apiOriginFor(provider)}/v1/tools`

const isDeepSeekHost = (provider: Provider): boolean => {
  try {
    return new URL(apiOriginFor(provider)).hostname.toLowerCase() === 'api.deepseek.com'
  } catch {
    return false
  }
}

/**
 * DeepSeek 官方工具（联网搜索代理、语音接口）使用的服务商。
 * 与当前聊天服务商无关：只要列表里有能用的 DeepSeek 官方服务商，
 * 即使正在用别的模型，搜索/语音也仍然走它。
 * 优先内置常驻项，其次任何指向 api.deepseek.com 的 Anthropic 服务商。
 */
export const findDeepSeekProvider = (providers: Provider[]): Provider | null => {
  const usable = providers.filter(
    (provider) => provider.protocol === 'anthropic' && provider.apiKey.trim()
  )
  return (
    usable.find((provider) => provider.builtin && isDeepSeekHost(provider)) ??
    usable.find(isDeepSeekHost) ??
    null
  )
}

export const getDeepSeekProvider = (): Provider | null =>
  findDeepSeekProvider(useSettings.getState().providers)

/** 按 id 取服务商；会话级覆盖找不到时调用方再回退到全局当前服务商。 */
export const getProviderById = (id?: string | null): Provider | undefined =>
  id ? useSettings.getState().providers.find((provider) => provider.id === id) : undefined

/** 服务商模型名；未填时按协议退回默认模型。 */
export const modelForProvider = (provider?: Provider | null): string =>
  provider?.model.trim() || defaultModelFor(provider?.protocol ?? 'anthropic')

export const providerForSession = (
  session?: { providerId?: string | null } | null
): Provider | undefined => getProviderById(session?.providerId) ?? getActiveProvider() ?? undefined

/** 当前模型名；服务商未填时退回内置默认模型。 */
export const getModel = (): string => modelForProvider(getActiveProvider())

export const hasApiKey = (): boolean => Boolean(getActiveProvider()?.apiKey.trim())

export const hasApiKeyForProvider = (provider?: Provider | null): boolean =>
  Boolean(provider?.apiKey.trim())

/** 服务商列表与 activeProviderId 的唯一写入口，同时同步 apiKey 镜像和旧版存储键。 */
const commitProviders = (providers: Provider[], activeProviderId: string) => {
  const active =
    providers.find((provider) => provider.id === activeProviderId) ?? providers[0] ?? null
  write(KEYS.providers, JSON.stringify(providers))
  write(KEYS.activeProvider, active?.id ?? null)
  // 旧版本只读这个键；保留同步，降级安装后仍能使用当前服务商的 Key。
  write(KEYS.apiKey, active?.apiKey.trim() || null)
  useSettings.setState({
    providers,
    activeProviderId: active?.id ?? '',
    apiKey: active?.apiKey.trim() || null,
  })
}

export const setLocale = (locale: Locale) => {
  write(KEYS.locale, locale)
  useSettings.setState({ locale })
}

export const setThemePreference = (themePreference: ThemePreference) => {
  write(KEYS.themePreference, themePreference)
  useSettings.setState({ themePreference })
}

export const setTtsVoice = (ttsVoice: TtsVoice) => {
  write(KEYS.ttsVoice, ttsVoice)
  useSettings.setState({ ttsVoice })
}

/** 更新当前服务商的 Key；没有服务商时新建一个默认服务商。 */
export const setApiKey = (apiKey: string | null) => {
  const key = (apiKey ?? '').trim()
  const provider = getActiveProvider()
  if (!provider) {
    const next = createDefaultProvider(key)
    commitProviders([next], next.id)
    return
  }
  updateProvider(provider.id, {
    name: provider.name,
    protocol: provider.protocol,
    apiBase: provider.apiBase,
    apiKey: key,
    model: provider.model,
  })
}

/** 添加服务商；已有当前服务商时保持不动，没有时新建的立即启用。 */
export const addProvider = (input: ProviderInput): Provider => {
  const provider: Provider = {
    id: createProviderId(),
    name: input.name.trim() || '自定义服务商',
    protocol: input.protocol,
    openaiApi: input.protocol === 'openai' ? input.openaiApi ?? 'chat' : undefined,
    reasoningMode: input.protocol === 'openai' ? input.reasoningMode ?? 'auto' : undefined,
    extraBody: input.protocol === 'openai' ? input.extraBody : undefined,
    apiBase: normalizeApiBase(input.apiBase) || defaultApiBaseFor(input.protocol),
    apiKey: input.apiKey.trim(),
    model: input.model.trim() || defaultModelFor(input.protocol),
    contextWindow: input.contextWindow,
  }
  const { providers, activeProviderId } = useSettings.getState()
  const hasActive = providers.some((item) => item.id === activeProviderId)
  commitProviders([...providers, provider], hasActive ? activeProviderId : provider.id)
  return provider
}

export const updateProvider = (id: string, input: ProviderInput) => {
  const { providers, activeProviderId } = useSettings.getState()
  if (!providers.some((provider) => provider.id === id)) {
    return
  }
  const next = providers.map((provider) =>
    provider.id === id
      ? {
          ...provider,
          name: input.name.trim() || provider.name,
          protocol: input.protocol,
          openaiApi:
            input.protocol === 'openai'
              ? input.openaiApi ?? provider.openaiApi ?? 'chat'
              : undefined,
          reasoningMode:
            input.protocol === 'openai'
              ? Object.hasOwn(input, 'reasoningMode')
                ? input.reasoningMode ?? 'auto'
                : provider.reasoningMode ?? 'auto'
              : undefined,
          extraBody:
            input.protocol === 'openai'
              ? Object.hasOwn(input, 'extraBody')
                ? input.extraBody
                : provider.extraBody
              : undefined,
          apiBase: normalizeApiBase(input.apiBase) || defaultApiBaseFor(input.protocol),
          apiKey: input.apiKey.trim(),
          model: input.model.trim() || defaultModelFor(input.protocol),
          contextWindow: input.contextWindow,
        }
      : provider
  )
  commitProviders(next, activeProviderId || id)
}

/** 删除服务商；内置常驻服务商保留，删掉当前服务商时自动切到列表里的下一个。 */
export const removeProvider = (id: string) => {
  const { providers, activeProviderId } = useSettings.getState()
  if (providers.find((provider) => provider.id === id)?.builtin) {
    return
  }
  const next = providers.filter((provider) => provider.id !== id)
  const nextActive =
    activeProviderId === id
      ? next[0]?.id ?? ''
      : next.some((provider) => provider.id === activeProviderId)
        ? activeProviderId
        : next[0]?.id ?? ''
  commitProviders(next, nextActive)
}

export const setActiveProvider = (id: string) => {
  const { providers } = useSettings.getState()
  if (providers.some((provider) => provider.id === id)) {
    commitProviders(providers, id)
  }
}

/** 当前全局默认的提示词；activeSystemPromptId 失效时退到第一份。 */
export const getActiveSystemPrompt = (): SystemPromptPreset | null => {
  const { systemPrompts, activeSystemPromptId } = useSettings.getState()
  return (
    systemPrompts.find((prompt) => prompt.id === activeSystemPromptId) ?? systemPrompts[0] ?? null
  )
}

/** 按 id 查提示词；null/undefined 表示跟随全局默认。 */
export const findSystemPrompt = (id: string | null | undefined): SystemPromptPreset | null => {
  if (!id) {
    return null
  }
  return useSettings.getState().systemPrompts.find((prompt) => prompt.id === id) ?? null
}

/**
 * 解析请求使用的提示词正文：
 * - 传入 id 且存在 → 该预设
 * - 传 null/undefined 或 id 已被删除 → 全局默认
 * 返回空串时由调用方退回内置身份说明。
 */
export const getSystemPromptContent = (promptId?: string | null): string => {
  const prompt = promptId ? findSystemPrompt(promptId) : null
  return (prompt ?? getActiveSystemPrompt())?.content ?? ''
}

/** 提示词列表与 activeSystemPromptId 的唯一写入口。 */
const commitPrompts = (systemPrompts: SystemPromptPreset[], activeSystemPromptId: string) => {
  const active =
    systemPrompts.find((prompt) => prompt.id === activeSystemPromptId) ?? systemPrompts[0] ?? null
  write(KEYS.systemPrompts, JSON.stringify(systemPrompts))
  write(KEYS.activeSystemPrompt, active?.id ?? null)
  useSettings.setState({
    systemPrompts,
    activeSystemPromptId: active?.id ?? '',
  })
}

/** 添加一份提示词；已有默认时保持默认不变。 */
export const addSystemPrompt = (name: string, content: string): SystemPromptPreset => {
  const prompt: SystemPromptPreset = {
    id: createPromptId(),
    name: name.trim() || '新提示词',
    content,
  }
  const { systemPrompts, activeSystemPromptId } = useSettings.getState()
  const hasActive = systemPrompts.some((item) => item.id === activeSystemPromptId)
  commitPrompts([...systemPrompts, prompt], hasActive ? activeSystemPromptId : prompt.id)
  return prompt
}

export const updateSystemPrompt = (id: string, name: string, content: string) => {
  const { systemPrompts, activeSystemPromptId } = useSettings.getState()
  if (!systemPrompts.some((prompt) => prompt.id === id)) {
    return
  }
  commitPrompts(
    systemPrompts.map((prompt) =>
      prompt.id === id
        ? { ...prompt, name: name.trim() || prompt.name, content }
        : prompt
    ),
    activeSystemPromptId || id
  )
}

/** 删除提示词；删掉默认项时自动切到下一份。 */
export const removeSystemPrompt = (id: string) => {
  const { systemPrompts, activeSystemPromptId } = useSettings.getState()
  const next = systemPrompts.filter((prompt) => prompt.id !== id)
  const nextActive =
    activeSystemPromptId === id
      ? next[0]?.id ?? ''
      : next.some((prompt) => prompt.id === activeSystemPromptId)
        ? activeSystemPromptId
        : next[0]?.id ?? ''
  commitPrompts(next, nextActive)
}

export const setActiveSystemPrompt = (id: string) => {
  const { systemPrompts } = useSettings.getState()
  if (systemPrompts.some((prompt) => prompt.id === id)) {
    commitPrompts(systemPrompts, id)
  }
}

/** 兼容旧调用：直接改当前默认提示词的正文。 */
export const setSystemPrompt = (content: string) => {
  const active = getActiveSystemPrompt()
  if (active) {
    updateSystemPrompt(active.id, active.name, content.trim())
  } else {
    addSystemPrompt(isChineseBrowser() ? '默认' : 'Default', content.trim())
  }
}

export const setThinking = (thinking: boolean) => {
  write(KEYS.thinking, String(thinking))
  useSettings.setState({ thinking })
}

export const setThinkingEffort = (thinkingEffort: ThinkingEffort) => {
  write(KEYS.thinkingEffort, thinkingEffort)
  useSettings.setState({ thinkingEffort })
}

export const setAutoExpandThinking = (autoExpandThinking: boolean) => {
  write(KEYS.autoExpandThinking, String(autoExpandThinking))
  useSettings.setState({ autoExpandThinking })
}

export const setAutoCollapseThinking = (autoCollapseThinking: boolean) => {
  write(KEYS.autoCollapseThinking, String(autoCollapseThinking))
  useSettings.setState({ autoCollapseThinking })
}

export const setFontScale = (fontScale: FontScale) => {
  write(KEYS.fontScale, fontScale === 'standard' ? null : fontScale)
  useSettings.setState({ fontScale })
}

export const setSearch = (search: boolean) => {
  write(KEYS.search, String(search))
  useSettings.setState({ search })
}

export const setSiderCollapsed = (siderCollapsed: boolean) => {
  write(KEYS.siderCollapsed, String(siderCollapsed))
  useSettings.setState({ siderCollapsed })
}
