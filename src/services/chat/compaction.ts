import { getVisibleMessages } from './branches.js'
import { getReplyText } from './reply.js'
import type { Message, Session, SessionCompaction } from './types.js'

/** 摘要请求最多带入的字符数，防止压缩请求本身超出上下文 */
const MAX_TRANSCRIPT_CHARS = 80_000
/** 压缩后保留的最近对话轮数（按用户消息计） */
export const COMPACTION_KEEP_ROUNDS = 6

export type CompactionPlan = {
  /** 最后一条被摘要的消息；之后的对话继续按原文发送 */
  cutoffMessageId: string
  summarizedCount: number
  keptCount: number
}

/**
 * 计算压缩计划：保留最近 N 轮对话，把更早的消息汇总成摘要。
 * 至少要有 N+1 轮用户消息，才会产生“摘要 + 保留近期”的效果。
 */
export const getCompactionPlan = (
  session: Session,
  keepRounds = COMPACTION_KEEP_ROUNDS
): CompactionPlan | null => {
  const visible = getVisibleMessages(session)
  const userIndexes = visible
    .map((message, index) => (message.role === 'user' ? index : -1))
    .filter((index) => index >= 0)
  if (userIndexes.length <= keepRounds) {
    return null
  }
  const keepStartIndex = userIndexes[userIndexes.length - keepRounds]
  if (keepStartIndex <= 0) {
    return null
  }
  const cutoffIndex = keepStartIndex - 1
  return {
    cutoffMessageId: visible[cutoffIndex].id,
    summarizedCount: cutoffIndex + 1,
    keptCount: visible.length - cutoffIndex - 1,
  }
}

/** 请求前应用压缩：只保留截止点之后的消息，摘要进 system prompt */
export const applyCompaction = (
  history: Message[],
  compaction?: SessionCompaction
): { history: Message[]; summary: string } => {
  if (!compaction) {
    return { history, summary: '' }
  }
  const cutoff = history.findIndex((message) => message.id === compaction.beforeMessageId)
  if (cutoff < 0) {
    // 当前分支不包含压缩截止点（例如切到了旧分支），不应用摘要。
    return { history, summary: '' }
  }
  return {
    history: history.slice(cutoff + 1),
    summary: compaction.summary.trim(),
  }
}

/** 展示层用：压缩截止点在当前分支中的位置 */
export const compactionCutoffIndex = (
  messages: Message[],
  compaction?: SessionCompaction
): number => {
  if (!compaction) {
    return -1
  }
  return messages.findIndex((message) => message.id === compaction.beforeMessageId)
}

/** 把待压缩的消息拼成摘要请求的用户内容；已有摘要会放在最前面 */
export const buildCompactionTranscript = (
  messages: Message[],
  previousSummary?: string
): string => {
  const parts: string[] = []
  if (previousSummary?.trim()) {
    parts.push(`已有摘要：\n${previousSummary.trim()}`)
  }
  for (const message of messages) {
    if (message.role === 'user') {
      const files = message.files.length
        ? `\n附件：${message.files.map((file) => file.name).join('、')}`
        : ''
      if (message.content.trim() || files) {
        parts.push(`用户：${message.content.trim()}${files}`)
      }
    } else {
      const text = getReplyText(message).trim()
      if (text) {
        parts.push(`助手：${text}`)
      }
    }
  }
  let transcript = parts.join('\n\n')
  if (transcript.length > MAX_TRANSCRIPT_CHARS) {
    const head = Math.floor(MAX_TRANSCRIPT_CHARS / 2)
    const tail = MAX_TRANSCRIPT_CHARS - head
    transcript = `${transcript.slice(0, head)}\n\n…（中间内容过长，已省略）…\n\n${transcript.slice(-tail)}`
  }
  return transcript
}
