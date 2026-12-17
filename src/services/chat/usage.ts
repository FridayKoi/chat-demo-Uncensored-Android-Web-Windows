import type { MessageUsage } from '../api/types.js'
import type { AssistantMessage, UsageProtocol } from './types.js'

/** 统一两种协议的 usage 口径 */
export type NormalizedUsage = {
  /** 总输入 token（Anthropic 含缓存写入/命中；OpenAI 为 prompt_tokens） */
  promptTokens: number
  /** 缓存命中的输入 token */
  cachedTokens: number
  /** 缓存写入 token（仅 Anthropic） */
  cacheWriteTokens: number
  /** 输出 token */
  outputTokens: number
}

export const normalizeUsage = (
  usage: MessageUsage,
  protocol: UsageProtocol = 'anthropic'
): NormalizedUsage => {
  if (protocol === 'openai' || protocol === 'openai-responses') {
    // OpenAI 的 prompt_tokens 已经包含 cached_tokens，不能再相加
    return {
      promptTokens: usage.total_input_tokens ?? usage.input_tokens,
      cachedTokens: usage.cached_input_tokens ?? usage.cache_read_input_tokens,
      cacheWriteTokens: 0,
      outputTokens: usage.output_tokens,
    }
  }
  return {
    promptTokens:
      usage.total_input_tokens ??
      usage.input_tokens + usage.cache_creation_input_tokens + usage.cache_read_input_tokens,
    cachedTokens: usage.cached_input_tokens ?? usage.cache_read_input_tokens,
    cacheWriteTokens: usage.cache_creation_input_tokens,
    outputTokens: usage.output_tokens,
  }
}

export const cacheHitRate = (usage: NormalizedUsage): number | null =>
  usage.promptTokens > 0 ? usage.cachedTokens / usage.promptTokens : null

/** 回复的生成速度；首 token 之前不算，避免把排队和网络等待算进去 */
export const replyTps = (message: AssistantMessage): number | null => {
  const { usage, firstTokenAt, completedAt } = message
  if (!usage || firstTokenAt === undefined || completedAt === undefined) {
    return null
  }
  const seconds = (completedAt - firstTokenAt) / 1000
  if (seconds <= 0 || usage.output_tokens <= 0) {
    return null
  }
  return usage.output_tokens / seconds
}

export type SessionUsageSummary = {
  promptTokens: number
  cachedTokens: number
  cacheWriteTokens: number
  outputTokens: number
  totalTokens: number
  cacheHitRate: number | null
  requestCount: number
}

/** 当前分支全部回复的累计用量；包含搜索预取与压缩摘要请求 */
export const summarizeSessionUsage = (
  messages: AssistantMessage[],
  extraUsages: ReadonlyArray<{ usage: MessageUsage; protocol: UsageProtocol }> = []
): SessionUsageSummary => {
  let promptTokens = 0
  let cachedTokens = 0
  let cacheWriteTokens = 0
  let outputTokens = 0
  let requestCount = 0

  const add = (usage: MessageUsage, protocol: UsageProtocol) => {
    const normalized = normalizeUsage(usage, protocol)
    promptTokens += normalized.promptTokens
    cachedTokens += normalized.cachedTokens
    cacheWriteTokens += normalized.cacheWriteTokens
    outputTokens += normalized.outputTokens
    requestCount += 1
  }

  for (const message of messages) {
    if (message.usage) {
      add(message.usage, message.usageProtocol ?? 'anthropic')
    }
    if (message.searchUsage) {
      add(message.searchUsage, message.searchUsageProtocol ?? 'anthropic')
    }
  }
  for (const extra of extraUsages) {
    add(extra.usage, extra.protocol)
  }

  return {
    promptTokens,
    cachedTokens,
    cacheWriteTokens,
    outputTokens,
    totalTokens: promptTokens + outputTokens,
    cacheHitRate: promptTokens > 0 ? cachedTokens / promptTokens : null,
    requestCount,
  }
}

/** 一条回复的上下文占用；窗口未知时返回 null */
export const messageContextUsage = (
  message: AssistantMessage,
  fallbackWindow?: number
): { used: number; window: number; ratio: number } | null => {
  if (!message.usage) {
    return null
  }
  const window = message.contextWindow ?? fallbackWindow
  if (!window || window <= 0) {
    return null
  }
  const usage = normalizeUsage(message.usage, message.usageProtocol ?? 'anthropic')
  return { used: usage.promptTokens, window, ratio: usage.promptTokens / window }
}
