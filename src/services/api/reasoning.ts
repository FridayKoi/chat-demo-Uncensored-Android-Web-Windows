import type { Provider } from '../settings.js'

/** resolveReasoningKind 解析后的具体字段类型（不含 auto）。 */
export type ResolvedReasoningKind = Exclude<Provider['reasoningMode'] & string, 'auto'>

const OPENAI_REASONING_MODEL = /^(o[134](?:$|[-_.])|gpt-5(?:$|[-_.])|gpt-6(?:$|[-_.])|codex)/i

/**
 * Chat Completions 下的思考参数字段类型：
 * 显式选择优先；auto 按 baseUrl / 模型名判断，识别不了返回 none（保守不发）。
 */
export const resolveReasoningKind = (provider: Provider): ResolvedReasoningKind => {
  const chosen = provider.reasoningMode
  if (chosen && chosen !== 'auto') {
    return chosen
  }
  const base = provider.apiBase.toLowerCase()
  const model = provider.model.trim().toLowerCase()
  if (base.includes('openrouter.ai')) {
    return 'openrouter'
  }
  if (model.includes('deepseek')) {
    return 'deepseek'
  }
  if (model.includes('qwen') || model.includes('qwq')) {
    return 'qwen'
  }
  if (/(glm|zai|kimi|moonshot|minimax)/.test(model) || base.includes('bigmodel.cn') || base.includes('z.ai')) {
    return 'thinking'
  }
  if (OPENAI_REASONING_MODEL.test(model) || model.includes('codex')) {
    return 'reasoning_effort'
  }
  return 'none'
}

/** 我们的 low/high/max → OpenAI / OpenRouter 的 low/medium/high。 */
const openAIEffort = (effort: string | undefined): string => {
  if (!effort) {
    return 'medium'
  }
  if (effort === 'low' || effort === 'minimal') {
    return 'low'
  }
  if (effort === 'medium' || effort === 'high') {
    return effort
  }
  return 'high'
}

/**
 * 按 provider 的规则把思考字段写进 Chat Completions 请求体。
 * 返回本次写入的字段名列表，供 400 降级时精确剥离。
 */
export const applyReasoningFields = (
  target: Record<string, unknown>,
  provider: Provider,
  enabled: boolean,
  effort: string | undefined
): string[] => {
  const kind = resolveReasoningKind(provider)
  const applied: string[] = []
  const set = (key: string, value: unknown) => {
    target[key] = value
    applied.push(key)
  }
  if (!enabled) {
    // 只在明确知道该字段能关闭思考时才发关闭形态；其余模型保持省略，避免乱发参数 400
    switch (kind) {
      case 'deepseek':
      case 'thinking':
        set('thinking', { type: 'disabled' })
        break
      case 'qwen':
        set('enable_thinking', false)
        break
      case 'openrouter':
        set('reasoning', { effort: 'none' })
        break
      default:
        break
    }
    return applied
  }
  switch (kind) {
    case 'reasoning_effort':
      set('reasoning_effort', openAIEffort(effort))
      break
    case 'deepseek':
      set('thinking', { type: 'enabled' })
      set('reasoning_effort', effort ?? 'high')
      break
    case 'qwen':
      set('enable_thinking', true)
      break
    case 'thinking':
      set('thinking', { type: 'enabled' })
      break
    case 'openrouter':
      set('reasoning', { effort: openAIEffort(effort) })
      break
    default:
      break
  }
  return applied
}

/** 把服务商配置里的额外请求体合并进来；core 字段强制保留（model / messages / input / stream）。 */
export const applyExtraBody = (
  target: Record<string, unknown>,
  extraBody: Provider['extraBody'],
  core: Record<string, unknown>
): void => {
  if (!extraBody || typeof extraBody !== 'object' || Array.isArray(extraBody)) {
    Object.assign(target, core)
    return
  }
  for (const [key, value] of Object.entries(extraBody)) {
    target[key] = value
  }
  Object.assign(target, core)
}

// 运行期降级缓存：某个 base+model(+mode) 已确认不接受思考参数，之后不再发送
const unsupportedReasoning = new Set<string>()

export const reasoningFallbackKey = (
  provider: Provider,
  api: 'chat' | 'responses'
): string => {
  const base = provider.apiBase.replace(/\/+$/, '')
  const model = provider.model.trim()
  return api === 'chat'
    ? `${base}|${model}|chat|${provider.reasoningMode ?? 'auto'}`
    : `${base}|${model}|responses`
}

export const hasReasoningFallback = (provider: Provider, api: 'chat' | 'responses'): boolean =>
  unsupportedReasoning.has(reasoningFallbackKey(provider, api))

export const markReasoningFallback = (provider: Provider, api: 'chat' | 'responses'): void => {
  unsupportedReasoning.add(reasoningFallbackKey(provider, api))
}
