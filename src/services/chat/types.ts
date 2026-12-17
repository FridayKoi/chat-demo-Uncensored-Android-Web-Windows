import type { TranslationMessage } from '../../i18n/index.js'
import type { ThinkingEffort } from '../settings.js'
import type { ApiErrorKind } from '../api/client.js'
import type {
  ChatModel,
  MessageUsage,
  ServerToolBlock,
  StopDetails,
  StopReason,
  TextCitation,
} from '../api/types.js'

/**
 * 消息附件。id 是本地标识（IndexedDB files 表的主键，原件按它存储，所有引用同一 id 的消息共用一份），
 * 导入的附件沿用导出产物里的文件 ID；本地没有原件的附件只展示文件名，不进入请求。
 * serverId 是 Files API 返回的 file_id，导入的数据或尚未上传成功的文件为 null，发送前补传。
 */
export type FileAttachment = {
  id: string
  serverId: string | null
  /** 当前 serverId 对应的上传图片已确认符合长边限制。旧记录缺少此字段。 */
  imageSizeChecked?: boolean
  name: string
  size: number
  /** 附件类别；导入时沿用归档的 is_image，不由 MIME 识别结果决定。 */
  isImage: boolean
  /** 具体 MIME；导入时没有原件或无法识别的为空字符串，不影响图片身份。 */
  mimeType: string
}

/** 本地消息的分支关系；字段缺省时按线性消息列表处理。 */
type MessageBranch = {
  parentId?: string | null
  /** 当前选中的下一条消息；切换版本时保留每条分支原有的选择。 */
  selectedChildId?: string
}

export type UserMessage = MessageBranch & {
  id: string
  role: 'user'
  content: string
  files: FileAttachment[]
  createdAt: number
}

/** 思考块：thinking_delta 累积，签名随 signature_delta 到达；历史轮次的思考服务端会丢弃，不回传 */
export type ThinkingPart = {
  type: 'thinking'
  thinking: string
  signature?: string
  /** content_block_start 的时间；没有事件时间的历史块缺省 */
  startedAt?: number
  /** content_block_stop（或回复结束）的时间 */
  endedAt?: number
  /** 仅有耗时、没有事件时间时保存秒数。 */
  elapsedSeconds?: number
}

/** 文本块：text_delta 累积，citations_delta 追加引用 */
export type TextPart = {
  type: 'text'
  text: string
  citations?: TextCitation[]
  /** 服务端提示文案，仅用于展示，不作为模型回答参与上下文或续写。 */
  isTemplate?: boolean
}

/** 服务端工具调用与结果块按协议原样保存；历史请求只回传 read_link 调用与结果 */
export type ReplyBlock = ThinkingPart | TextPart | ServerToolBlock

/**
 * pending：已发出请求，还没收到事件；streaming：正在接收；
 * done：收到 message_stop；stopped：用户停止或页面关闭；error：请求或流出错
 */
export type ReplyStatus = 'pending' | 'streaming' | 'done' | 'stopped' | 'error'

/**
 * usage 统计口径：Anthropic 的 input/cache 字段与 OpenAI 的 prompt/cached 不同。
 * openai-responses 是上一版独立协议留下的历史值，仅用于兼容旧会话数据，按 OpenAI 口径统计。
 */
export type UsageProtocol = 'anthropic' | 'openai' | 'openai-responses'

export type AssistantMessage = MessageBranch & {
  id: string
  role: 'assistant'
  createdAt: number
  /** 未记录模型时为 null，续写使用当前默认模型。 */
  model: ChatModel | null
  /** 请求时是否开启深度思考 */
  thinking?: boolean
  /** 请求时是否声明 deepseek_web_search；关闭时仍声明 deepseek_read_url */
  search?: boolean
  /** 是否允许作为续写前缀；仍需满足回复状态与内容限制。 */
  prefix: boolean
  status: ReplyStatus
  /** 可识别的内容块按接收顺序排列；续写产生的块追加在已有块之后 */
  blocks: ReplyBlock[]
  stopReason?: StopReason
  stopDetails?: StopDetails
  /** 最近一次请求的用量，续写后更新 */
  usage?: MessageUsage
  /** usage 的协议口径；旧数据缺省按 Anthropic 处理 */
  usageProtocol?: UsageProtocol
  /** 本次请求使用的上下文窗口（tokens），用于计算占用率 */
  contextWindow?: number
  /** 主请求首个内容块到达时间，不含搜索预取和网络等待 */
  firstTokenAt?: number
  /** 回复结束（done/stopped/error）时间，用于 TPS */
  completedAt?: number
  /** OpenAI 协议下 DeepSeek 搜索预取请求的用量 */
  searchUsage?: MessageUsage
  searchUsageProtocol?: UsageProtocol
  error?: {
    /** upload：发送前补传附件失败，请求没有发出 */
    kind: ApiErrorKind | 'upload'
    message: string
    status?: number
    localMessage?: TranslationMessage
    /** 服务端 error.code / error.type / 原始响应体 */
    code?: string
    type?: string
    raw?: string
    /** 仅 upload：重新上传是否可能成功（网络、限流、服务端繁忙）；过大、格式不支持为 false */
    retryable?: boolean
  }
}

export type Message = UserMessage | AssistantMessage

/** 会话级辅助请求用量（压缩摘要等），撤销压缩后仍计入累计消耗 */
export type SessionExtraUsage = {
  kind: 'compaction'
  usage: MessageUsage
  protocol: UsageProtocol
  createdAt: number
}

/** 手动压缩后的上下文摘要；原始消息仍保留，只影响后续请求与展示提示。 */
export type SessionCompaction = {
  /** 送给模型的摘要正文 */
  summary: string
  /** 最后一条被摘要的消息 id；之后的对话继续按原文发送 */
  beforeMessageId: string
  createdAt: number
  model: ChatModel | null
  protocol: UsageProtocol
  /** 生成摘要那次请求的用量 */
  usage?: MessageUsage
}

export type Session = {
  id: string
  title: string
  createdAt: number
  updatedAt: number
  /** 本对话覆盖使用的系统提示词；null/undefined 表示跟随全局默认。 */
  systemPromptId?: string | null
  /** 本对话使用的服务商；null/undefined 表示跟随全局当前服务商。 */
  providerId?: string | null
  /** 本对话的思考强度；null/undefined 表示跟随全局设置。 */
  thinkingEffort?: ThinkingEffort | null
  /** 置顶显示在会话列表最上方 */
  pinned?: boolean
  /** 归档：从主列表隐藏，仍保留消息与附件，可从侧栏「已归档」恢复 */
  archived?: boolean
  /** 包含所有分支的消息，按创建顺序存储。 */
  messages: Message[]
  /** undefined 表示线性消息列表；null 表示空会话。 */
  rootMessageId?: string | null
  /** 手动压缩上下文；undefined 表示未压缩 */
  compaction?: SessionCompaction
  /** 辅助请求用量台账，独立于当前压缩状态 */
  extraUsage?: SessionExtraUsage[]
}

/** 会话列表元数据；消息只在打开会话时加载。 */
export type SessionSummary = Pick<
  Session,
  'id' | 'title' | 'createdAt' | 'updatedAt' | 'systemPromptId' | 'pinned' | 'archived'
>

/** 显式提取字段，避免将完整会话的消息带进列表。 */
export const toSessionSummary = (session: SessionSummary): SessionSummary => ({
  id: session.id,
  title: session.title,
  createdAt: session.createdAt,
  updatedAt: session.updatedAt,
  systemPromptId: session.systemPromptId,
  // 统一成 boolean：旧数据没有这个字段，undefined 和 false 不能混进排序/分组。
  pinned: session.pinned === true,
  archived: session.archived === true,
})
