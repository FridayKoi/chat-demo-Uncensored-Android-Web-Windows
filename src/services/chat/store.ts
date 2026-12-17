import { create } from 'zustand'
import { translate } from '../../i18n/index.js'
import { getAbortReason, throwIfAborted } from '../../utils/abort.js'
import { createId } from '../../utils/id.js'
import { ApiError, streamMessage } from '../api/client.js'
import { searchContextFor, searchWithDeepSeek, shouldSearchQuery } from '../api/search.js'
import { buildCompactionTranscript, getCompactionPlan, applyCompaction } from './compaction.js'
import { buildOpenAIFilePayloads } from './openaiFiles.js'
import type { CreateMessageRequest, MessageStreamEvent, MessageUsage } from '../api/types.js'
import { extractFileIds, getFileErrorCode, isRetryableApiError } from '../api/errors.js'
import {
  cancelUpload,
  checkImageFileIds,
  describeUploadError,
  uploadAttachment,
  useUploads,
} from '../attachments.js'
import {
  useSettings,
  getDeepSeekProvider,
  getSystemPromptContent,
  isOpenAIProtocol,
  modelForProvider,
  providerForSession,
  type Provider,
} from '../settings.js'
import { appendBranch, getVisibleMessages, normalizeSession, selectVersion } from './branches.js'
import * as db from './db.js'
import {
  clearAllDrafts,
  clearDraft,
  clearSentDraft,
  getDraft,
  prepareDraftMessage,
} from './drafts.js'
import {
  applyEvent,
  canContinueReply,
  getContextRounds,
  settleReply,
  toRequestMessages,
} from './reply.js'
import {
  toSessionSummary,
  type AssistantMessage,
  type FileAttachment,
  type Message,
  type Session,
  type SessionSummary,
  type SessionCompaction,
  type UserMessage,
} from './types.js'

/** 未设置自定义系统提示词时使用的助手身份说明 */
const SYSTEM_PROMPT = '你是DeepSeek，由深度求索公司创造的AI'
/** 保留最近打开的详情；当前会话、生成中及尚未成功保存的会话不淘汰。 */
const SESSION_CACHE_LIMIT = 5
/** 服务端判定 file_id 失效后，重新补传并重发的最多次数（不含首次请求） */
const FILE_RETRY_LIMIT = 2
/** 退避基数，第 n 次重试等待 2^n 倍；连续失败达到上限就放弃，把原始报错展示出来 */
const FILE_RETRY_BASE_DELAY = 1000

/** 阅读链接始终开启，智能搜索开关控制是否另行声明搜索工具（含边想边搜）。 */
const serverTools = (search: boolean): CreateMessageRequest['tools'] => {
  const tools: CreateMessageRequest['tools'] = [
    { type: 'deepseek_read_url', name: 'deepseek_read_url' },
  ]
  if (search) {
    tools.push({ type: 'deepseek_web_search', name: 'deepseek_web_search' })
  }
  return tools
}

/** 搜索预取失败时补一个可展示的失败块，主回答仍继续。 */
const failedSearchEvents = (query: string): MessageStreamEvent[] => {
  const toolUseId = 'srvtoolu_local_search_failed'
  return [
    {
      type: 'content_block_start',
      index: 1000,
      content_block: {
        type: 'server_tool_use',
        id: toolUseId,
        name: 'deepseek_web_search',
        input: { action: 'search', queries: [query] },
        caller: { type: 'direct' },
        kind: 'search',
      },
    },
    {
      type: 'content_block_start',
      index: 1001,
      content_block: {
        type: 'web_search_tool_result',
        tool_use_id: toolUseId,
        content: [{ type: 'web_search_tool_result_error', error_code: 'unavailable' }],
        kind: 'search',
      },
    },
  ]
}

/** 允许自动补标题的请求；手动重命名后取消本轮标题写入，包含主动清空标题的情况。 */
const titleRequests = new Set<AbortController>()

type ChatState = {
  ready: boolean
  initError: boolean
  /** 历史导入或全部删除期间锁定交互，提交成功前仍展示原有记录。 */
  importingHistory: boolean
  /** 仅列表元数据，按 updatedAt 降序；流式消息更新不会改变此数组。 */
  sessions: SessionSummary[]
  sessionCache: Record<string, Session>
  sessionLoadErrors: Record<string, boolean>
  sessionSaveErrors: Record<string, boolean>
  /** null 表示新对话（欢迎页） */
  activeId: string | null
  /** 正在生成回复的会话 */
  streaming: Record<string, AbortController>
}

export const useChatStore = create<ChatState>(() => ({
  ready: false,
  initError: false,
  importingHistory: false,
  sessions: [],
  sessionCache: {},
  sessionLoadErrors: {},
  sessionSaveErrors: {},
  activeId: null,
  streaming: {},
}))

const { getState: get, setState: set } = useChatStore

/**
 * `pinned` 在旧会话/导入会话里可能是 undefined，新会话也可能还没写入这个字段。
 * 不能直接比较原始值：undefined 和 false 都属于“未置顶”，否则排序比较器
 * 会出现 cmp(a,b)=1 且 cmp(b,a)=1 的矛盾，整张列表的顺序被打乱。
 */
const sortSessions = (sessions: SessionSummary[]) =>
  [...sessions].sort((a, b) => {
    const pinRank = (session: SessionSummary) => (session.pinned === true ? 1 : 0)
    const byPin = pinRank(b) - pinRank(a)
    if (byPin !== 0) {
      return byPin
    }
    // 导入数据可能有解析失败的时间；把它当作最旧，避免 NaN 让比较器失效。
    const time = (session: SessionSummary) =>
      Number.isFinite(session.updatedAt) ? session.updatedAt : 0
    return time(b) - time(a)
  })

const getSession = (id: string) => {
  const cache = get().sessionCache
  return Object.hasOwn(cache, id) ? cache[id] : undefined
}

const getStreamController = (id: string) => {
  const streams = get().streaming
  return Object.hasOwn(streams, id) ? streams[id] : undefined
}

/** 列表摘要用到的字段都要比较；漏掉 pinned/systemPromptId 时，已加载会话的置顶不会更新侧栏 */
const sameSummary = (a: SessionSummary, b: SessionSummary) =>
  a.title === b.title &&
  a.createdAt === b.createdAt &&
  a.updatedAt === b.updatedAt &&
  a.pinned === b.pinned &&
  a.archived === b.archived &&
  a.systemPromptId === b.systemPromptId

const sessionAccess = new Map<string, number>()
const unsavedSessions = new Set<string>()
/** 保存失败时保留原件，重试成功后才释放。 */
const pendingFiles = new Map<string, db.StoredFile[]>()
const deletingSessions = new Set<string>()
const deletionTasks = new Set<Promise<boolean>>()
const streamFlushes = new Map<string, () => void>()
let accessSequence = 0
let historyEpoch = 0
let initTask: Promise<void> | undefined
const sessionLoads = new Map<string, { promise: Promise<void> }>()

const touchSession = (id: string) => sessionAccess.set(id, ++accessSequence)

const trimSessionCache = () => {
  const state = get()
  const ids = Object.keys(state.sessionCache)
  if (ids.length <= SESSION_CACHE_LIMIT) {
    return
  }
  const removable = ids
    .filter(
      (id) =>
        id !== state.activeId &&
        !Object.hasOwn(state.streaming, id) &&
        !unsavedSessions.has(id) &&
        !deletingSessions.has(id)
    )
    .sort((a, b) => (sessionAccess.get(a) ?? 0) - (sessionAccess.get(b) ?? 0))
  const evicted = new Set(removable.slice(0, ids.length - SESSION_CACHE_LIMIT))
  for (const id of evicted) {
    sessionAccess.delete(id)
  }
  if (evicted.size > 0) {
    set({
      sessionCache: Object.fromEntries(
        Object.entries(state.sessionCache).filter(([id]) => !evicted.has(id))
      ),
    })
  }
}

const updateSession = (id: string, update: (session: Session) => Session) =>
  set((state) => {
    const previous = Object.hasOwn(state.sessionCache, id) ? state.sessionCache[id] : undefined
    if (!previous) {
      return state
    }
    const session = update(previous)
    if (session === previous) {
      return state
    }
    return {
      sessionCache: { ...state.sessionCache, [id]: session },
      sessions: sameSummary(previous, session)
        ? state.sessions
        : sortSessions(
            state.sessions.map((summary) =>
              summary.id === id ? toSessionSummary(session) : summary
            )
          ),
    }
  })

const updateReply = (sessionId: string, reply: AssistantMessage) =>
  updateSession(sessionId, (session) => ({
    ...session,
    messages: session.messages.map((message) =>
      message.id === reply.id
        ? { ...reply, parentId: message.parentId, selectedChildId: message.selectedChildId }
        : message
    ),
  }))

const persist = (sessionId: string) => {
  const session = getSession(sessionId)
  if (session) {
    unsavedSessions.add(sessionId)
    if (deletingSessions.has(sessionId)) {
      return
    }
    const epoch = historyEpoch
    const files = pendingFiles.get(sessionId)
    void db
      .saveSession(session, files)
      .then(() => {
        if (epoch !== historyEpoch || !getSession(sessionId)) {
          return
        }
        if (pendingFiles.get(sessionId) === files) {
          pendingFiles.delete(sessionId)
        }
        if (getSession(sessionId) === session) {
          unsavedSessions.delete(sessionId)
          set((state) => ({
            sessionSaveErrors: Object.fromEntries(
              Object.entries(state.sessionSaveErrors).filter(([id]) => id !== sessionId)
            ),
          }))
          trimSessionCache()
        }
      })
      .catch((error: unknown) => {
        db.reportStorageError('save session')(error)
        if (epoch === historyEpoch && getSession(sessionId)) {
          set((state) => ({
            sessionSaveErrors: { ...state.sessionSaveErrors, [sessionId]: true },
          }))
        }
      })
  }
}

export const retrySaveSessions = () => {
  if (!get().importingHistory) {
    unsavedSessions.forEach(persist)
  }
}

/** 离开前先合并尚未绘制的增量；隐藏期间浏览器可能暂停动画帧。 */
export const bindChatPersistence = () => {
  const save = () => {
    if (get().importingHistory) {
      return
    }
    for (const [id, flush] of streamFlushes) {
      flush()
      persist(id)
    }
    for (const id of unsavedSessions) {
      if (!streamFlushes.has(id)) {
        persist(id)
      }
    }
  }
  const onVisibilityChange = () => {
    if (document.visibilityState === 'hidden') {
      save()
    }
  }
  document.addEventListener('visibilitychange', onVisibilityChange)
  window.addEventListener('pagehide', save)
  return () => {
    document.removeEventListener('visibilitychange', onVisibilityChange)
    window.removeEventListener('pagehide', save)
  }
}

/** 按当前开关创建回复：深度思考对应 thinking，智能搜索控制 deepseek_web_search。 */
const createReply = (session?: Session): AssistantMessage => {
  const { thinking, search } = useSettings.getState()
  const provider = providerForSession(session)
  return {
    id: createId(),
    role: 'assistant',
    createdAt: Date.now(),
    model: modelForProvider(provider),
    thinking,
    search,
    prefix: true,
    status: 'pending',
    blocks: [],
    usageProtocol: provider?.protocol ?? 'anthropic',
    contextWindow: provider?.contextWindow,
  }
}

/** 旧会话没有 providerId 时，按最后一条回复的模型推断它原本用的服务商，避免以后跟着全局切换。 */
const inferSessionProvider = (session: Session): Session => {
  if (session.providerId !== undefined) {
    return session
  }
  const lastAssistant = [...session.messages]
    .reverse()
    .find(
      (message): message is AssistantMessage =>
        message.role === 'assistant' && Boolean(message.model)
    )
  const lastModel = lastAssistant?.model
  if (!lastModel) {
    return session
  }
  const provider = useSettings
    .getState()
    .providers.find((item) => modelForProvider(item) === lastModel)
  return provider ? { ...session, providerId: provider.id } : session
}

/** 仍在生成中的回复（页面关闭或导出时未结束）按「已停止」处理 */
const settleInterrupted = (session: Session): Session => {
  if (
    !session.messages.some(
      (m) => m.role === 'assistant' && (m.status === 'pending' || m.status === 'streaming')
    )
  ) {
    return session
  }
  return {
    ...session,
    messages: session.messages.map((m) =>
      m.role === 'assistant' && (m.status === 'pending' || m.status === 'streaming')
        ? settleReply(m, 'stopped', session.updatedAt)
        : m
    ),
  }
}

export const initChat = (): Promise<void> => {
  if (get().ready) {
    return Promise.resolve()
  }
  if (initTask) {
    return initTask
  }
  const epoch = historyEpoch
  set({ initError: false })
  initTask = (async () => {
    try {
      const summaries = await db.loadSessionSummaries()
      if (epoch === historyEpoch) {
        set({ ready: true, sessions: sortSessions(summaries) })
      }
    } catch (error) {
      if (epoch === historyEpoch) {
        set({ initError: true })
        db.reportStorageError('read local sessions')(error)
      }
    } finally {
      if (epoch === historyEpoch) {
        initTask = undefined
      }
    }
  })()
  return initTask
}

/** 同一会话合并并发读取；切换只改变 activeId，旧请求不会把界面切回去。 */
const ensureSessionLoaded = (id: string): Promise<void> => {
  if (getSession(id)) {
    return Promise.resolve()
  }
  const pending = sessionLoads.get(id)
  if (pending) {
    return pending.promise
  }
  const epoch = historyEpoch
  set((state) => ({ sessionLoadErrors: { ...state.sessionLoadErrors, [id]: false } }))
  const load = { promise: Promise.resolve() }
  sessionLoads.set(id, load)
  load.promise = (async () => {
    try {
      const stored = await db.loadSession(id)
      if (epoch !== historyEpoch || sessionLoads.get(id) !== load) {
        return
      }
      const summary = get().sessions.find((session) => session.id === id)
      if (!summary) {
        return
      }
      if (!stored) {
        throw new Error(`Session ${id} is missing from local storage`)
      }
      const settled = inferSessionProvider(settleInterrupted(normalizeSession(stored)))
      // 读取期间可能已在列表重命名，保留最新元数据，不能让旧读取覆盖它。
      const session = sameSummary(settled, summary) ? settled : { ...settled, ...summary }
      touchSession(id)
      set((state) => ({ sessionCache: { ...state.sessionCache, [id]: session } }))
      if (session !== stored) {
        persist(id)
      }
      trimSessionCache()
    } catch (error) {
      if (epoch === historyEpoch && sessionLoads.get(id) === load) {
        set((state) => ({ sessionLoadErrors: { ...state.sessionLoadErrors, [id]: true } }))
        db.reportStorageError('read session')(error)
      }
    } finally {
      if (sessionLoads.get(id) === load) {
        sessionLoads.delete(id)
      }
    }
  })()
  return load.promise
}

/** 等所有回复的收尾（落盘）完成 */
const waitForIdle = (sessionId?: string) =>
  new Promise<void>((resolve) => {
    const isIdle = (state: ChatState) =>
      sessionId === undefined
        ? Object.keys(state.streaming).length === 0
        : !Object.hasOwn(state.streaming, sessionId)
    if (isIdle(get())) {
      resolve()
      return
    }
    const unsubscribe = useChatStore.subscribe((state) => {
      if (isIdle(state)) {
        unsubscribe()
        resolve()
      }
    })
  })

/**
 * 替换历史对话：先写入暂存，成功后原子替换旧记录；写入为空即删除全部会话与附件。
 * 期间停止生成并禁止修改会话；失败时清除暂存，保留原有记录。
 */
export const replaceHistory = async (write: () => Promise<void>): Promise<number> => {
  if (get().importingHistory) {
    throw new Error('History replacement is already in progress')
  }
  set({ importingHistory: true })
  try {
    for (const controller of Object.values(get().streaming)) {
      controller.abort()
    }
    // 已开始的单条删除先同步到内存，避免本次替换失败后列表残留已被删除的记录。
    await Promise.all(deletionTasks)
    historyEpoch += 1
    initTask = undefined
    sessionLoads.clear()
    await waitForIdle()
    await db.clearStaging()
    let summaries: SessionSummary[]
    try {
      await write()
      summaries = await db.commitStaging()
    } catch (error) {
      await db.clearStaging().catch(db.reportStorageError('clear unfinished history replacement'))
      throw error
    }
    sessionAccess.clear()
    unsavedSessions.clear()
    pendingFiles.clear()
    clearAllDrafts()
    set({
      ready: true,
      initError: false,
      sessions: sortSessions(summaries),
      sessionCache: {},
      sessionLoadErrors: {},
      sessionSaveErrors: {},
      activeId: null,
    })
    return summaries.length
  } finally {
    set({ importingHistory: false })
    retrySaveSessions()
    const { activeId, ready } = get()
    // 替换失败时恢复被取消的详情读取，原有记录继续可用。
    if (activeId !== null) {
      void ensureSessionLoaded(activeId)
    } else if (!ready) {
      void initChat()
    }
  }
}

/**
 * 追加历史对话：新会话并入现有记录，当前会话、草稿和缓存保留。
 * 导入期间停止生成并禁止修改会话；失败时只清理暂存，现有数据不变。
 */
export const appendHistory = async (write: () => Promise<void>): Promise<number> => {
  if (get().importingHistory) {
    throw new Error('History import is already in progress')
  }
  set({ importingHistory: true })
  try {
    for (const controller of Object.values(get().streaming)) {
      controller.abort()
    }
    // 已开始的单条删除先同步到内存，避免本次导入失败后列表残留已被删除的记录。
    await Promise.all(deletionTasks)
    await waitForIdle()
    await db.clearStaging()
    let result: { summaries: SessionSummary[]; imported: number }
    try {
      await write()
      result = await db.commitStagingAppend()
    } catch (error) {
      await db.clearStaging().catch(db.reportStorageError('clear unfinished history import'))
      throw error
    }
    // 只替换列表，保留当前会话缓存、草稿和正在查看的位置。
    set({
      ready: true,
      initError: false,
      sessions: sortSessions(result.summaries),
    })
    trimSessionCache()
    return result.imported
  } finally {
    set({ importingHistory: false })
    retrySaveSessions()
    const { activeId, ready } = get()
    if (activeId !== null) {
      void ensureSessionLoaded(activeId)
    } else if (!ready) {
      void initChat()
    }
  }
}

export const newChat = () => {
  if (!get().importingHistory) {
    set({ activeId: null })
    trimSessionCache()
  }
}

export const selectSession = (id: string) => {
  if (!get().importingHistory && get().sessions.some((session) => session.id === id)) {
    touchSession(id)
    set({ activeId: id })
    void ensureSessionLoaded(id)
    trimSessionCache()
  }
}

/** 置顶 / 取消置顶：已加载会话走内存更新，未加载的直接改数据库记录。 */
export const pinSession = (id: string, pinned: boolean) => {
  if (get().importingHistory || deletingSessions.has(id)) {
    return
  }
  if (getSession(id)) {
    updateSession(id, (session) => ({ ...session, pinned }))
    persist(id)
  } else {
    set((state) => ({
      sessions: sortSessions(
        state.sessions.map((session) => (session.id === id ? { ...session, pinned } : session))
      ),
    }))
    void db.setSessionPinned(id, pinned).catch(db.reportStorageError('pin session'))
  }
}

/** 归档 / 恢复：已加载会话走内存更新，未加载的直接改数据库记录。归档不删除消息和附件。 */
export const archiveSession = (id: string, archived: boolean): boolean => {
  if (get().importingHistory || deletingSessions.has(id)) {
    return false
  }
  if (getSession(id)) {
    updateSession(id, (session) => ({ ...session, archived }))
    persist(id)
  } else {
    set((state) => ({
      sessions: sortSessions(
        state.sessions.map((session) => (session.id === id ? { ...session, archived } : session))
      ),
    }))
    void db.setSessionArchived(id, archived).catch(db.reportStorageError('archive session'))
  }
  return true
}

export const renameSession = (id: string, title: string) => {
  if (get().importingHistory || deletingSessions.has(id)) {
    return
  }
  const controller = getStreamController(id)
  if (controller) {
    titleRequests.delete(controller)
  }
  if (getSession(id)) {
    updateSession(id, (session) => ({ ...session, title }))
    persist(id)
  } else {
    set((state) => ({
      sessions: state.sessions.map((session) =>
        session.id === id ? { ...session, title } : session
      ),
    }))
    void db.renameSession(id, title).catch(db.reportStorageError('rename session'))
  }
}

/**
 * 手动压缩当前会话上下文：把较早的对话总结成摘要，保留最近 N 轮。
 * 原始消息不删除；后续请求只在 system prompt 里带摘要 + 截止点之后的消息。
 */
export const compactSession = async (sessionId: string): Promise<void> => {
  if (get().importingHistory || deletingSessions.has(sessionId) || getStreamController(sessionId)) {
    throw new Error('当前会话正在生成或导入，暂时不能压缩')
  }
  const session = getSession(sessionId)
  if (!session) {
    throw new Error('会话不存在')
  }
  const plan = getCompactionPlan(session)
  if (!plan) {
    throw new Error('对话轮次太少，暂时不需要压缩')
  }
  const visible = getVisibleMessages(session)
  const cutoff = visible.findIndex((message) => message.id === plan.cutoffMessageId)
  if (cutoff < 0) {
    throw new Error('找不到压缩截止点')
  }
  const transcript = buildCompactionTranscript(
    visible.slice(0, cutoff + 1),
    session.compaction?.summary
  )
  if (!transcript.trim()) {
    throw new Error('没有可压缩的文字内容')
  }
  const provider = providerForSession(session)
  if (!provider?.apiKey.trim()) {
    throw new Error('当前服务商没有配置 API Key')
  }

  const controller = new AbortController()
  let summary = ''
  let usage: MessageUsage | undefined
  const body: CreateMessageRequest = {
    model: modelForProvider(provider),
    system:
      '你是一个上下文压缩器。请把用户提供的对话历史压缩成一段可供后续对话继续使用的摘要。' +
      '必须保留：用户明确的要求与偏好、已确认的事实、重要的数据/代码/链接、未完成的任务和结论；' +
      '删除寒暄、重复表述和无关细节。不要编造，不要评价，直接输出摘要正文，控制在 800 字以内。',
    messages: [{ role: 'user', content: transcript }],
    thinking: { type: 'disabled' },
    // 与正常请求一致带上 read_url，避免个别端点拒绝空 tools 数组。
    tools: serverTools(false),
  }
  for await (const event of streamMessage(provider.apiKey, body, controller.signal, provider)) {
    if (event.type === 'content_block_start' && event.content_block.type === 'text') {
      summary += event.content_block.text
    } else if (event.type === 'content_block_delta' && event.delta.type === 'text_delta') {
      summary += event.delta.text
    } else if (event.type === 'message_delta' && event.usage) {
      usage = event.usage
    }
  }
  summary = summary.trim()
  if (!summary) {
    throw new Error('摘要为空，压缩失败')
  }
  const compaction: SessionCompaction = {
    summary,
    beforeMessageId: plan.cutoffMessageId,
    createdAt: Date.now(),
    model: modelForProvider(provider),
    protocol: provider.protocol,
    usage,
  }
  updateSession(sessionId, (current) => ({
    ...current,
    compaction,
    // 摘要请求的用量独立记账；撤销压缩也不会抹掉已经消耗的 token。
    extraUsage: usage
      ? [
          ...(current.extraUsage ?? []),
          {
            kind: 'compaction' as const,
            usage,
            protocol: provider.protocol,
            createdAt: compaction.createdAt,
          },
        ]
      : current.extraUsage,
    updatedAt: Date.now(),
  }))
  persist(sessionId)
}

/** 撤销手动压缩，恢复发送完整历史。 */
export const clearSessionCompaction = (sessionId: string) => {
  const session = getSession(sessionId)
  if (!session?.compaction) {
    return
  }
  updateSession(sessionId, (current) => {
    const next = { ...current, updatedAt: Date.now() }
    delete next.compaction
    return next
  })
  persist(sessionId)
}

/**
 * 从一条 AI 回复处 fork：复制当前分支到该回复为止，生成一个独立的新会话并打开。
 * 原会话保持不变；附件沿用同一批本地文件 id，删除任一会话时 db 会检查引用计数。
 */
export const forkSession = (sessionId: string, messageId: string): string | null => {
  if (get().importingHistory || deletingSessions.has(sessionId) || getStreamController(sessionId)) {
    return null
  }
  const session = getSession(sessionId)
  if (!session) {
    return null
  }
  const path = getVisibleMessages(session)
  const index = path.findIndex((message) => message.id === messageId)
  if (index < 0 || path[index].role !== 'assistant') {
    return null
  }
  const source = path.slice(0, index + 1)
  const ids = source.map(() => createId())
  const messages: Message[] = source.map((message, sourceIndex) => ({
    ...message,
    id: ids[sourceIndex],
    parentId: sourceIndex === 0 ? null : ids[sourceIndex - 1],
    selectedChildId: sourceIndex < ids.length - 1 ? ids[sourceIndex + 1] : undefined,
  }))
  const baseTitle = session.title.trim()
  const now = Date.now()
  const next: Session = {
    id: createId(),
    title: baseTitle ? `${baseTitle} · ${translate('branchSuffix')}` : translate('branchChat'),
    createdAt: now,
    updatedAt: now,
    systemPromptId: session.systemPromptId,
    providerId: session.providerId,
    thinkingEffort: session.thinkingEffort,
    messages,
    rootMessageId: ids[0] ?? null,
  }
  const summary = toSessionSummary(next)
  set((state) => ({
    sessions: sortSessions([summary, ...state.sessions]),
    sessionCache: { ...state.sessionCache, [next.id]: next },
    activeId: next.id,
  }))
  void db.saveSession(next).catch(db.reportStorageError('save forked session'))
  return next.id
}

/** 设置本对话使用的服务商；只影响这个会话的后续请求。 */
export const setSessionProvider = (id: string, providerId: string) => {
  if (get().importingHistory || deletingSessions.has(id)) {
    return
  }
  if (!getSession(id)) {
    return
  }
  updateSession(id, (session) => ({ ...session, providerId }))
  persist(id)
}

/** 设置本对话使用的思考强度；只影响这个会话的后续请求。 */
export const setSessionThinkingEffort = (
  id: string,
  thinkingEffort: NonNullable<Session['thinkingEffort']>
) => {
  if (get().importingHistory || deletingSessions.has(id)) {
    return
  }
  if (!getSession(id)) {
    return
  }
  updateSession(id, (session) => ({ ...session, thinkingEffort }))
  persist(id)
}

/** 设置本对话覆盖使用的系统提示词；null 表示跟随全局默认。 */
export const setSessionSystemPrompt = (id: string, promptId: string | null) => {
  if (get().importingHistory || deletingSessions.has(id)) {
    return
  }
  if (getSession(id)) {
    updateSession(id, (session) => ({ ...session, systemPromptId: promptId }))
    persist(id)
  } else {
    set((state) => ({
      sessions: state.sessions.map((session) =>
        session.id === id ? { ...session, systemPromptId: promptId } : session
      ),
    }))
    void db.setSessionSystemPrompt(id, promptId).catch(db.reportStorageError('set session prompt'))
  }
}

/**
 * 删除会话；本地原件仅在没有其他会话引用时清理。远端文件不删：导入、编辑、重新生成都会复用同一个附件，
 * 同一服务端文件可能被多个会话引用，不维护引用计数。
 */
export const removeSession = (id: string): Promise<boolean> => {
  const task = removeSessionData(id).finally(() => deletionTasks.delete(task))
  deletionTasks.add(task)
  return task
}

const removeSessionData = async (id: string): Promise<boolean> => {
  if (get().importingHistory || deletingSessions.has(id)) {
    return false
  }
  const epoch = historyEpoch
  deletingSessions.add(id)
  try {
    getStreamController(id)?.abort()
    // 等本会话的流收尾，避免删除之后又被收尾保存写回来。
    await waitForIdle(id)
    if (epoch !== historyEpoch) {
      return false
    }
    await db.deleteSession(id)
    if (epoch !== historyEpoch) {
      return true
    }
    sessionLoads.delete(id)
    sessionAccess.delete(id)
    unsavedSessions.delete(id)
    pendingFiles.delete(id)
    clearDraft(id)
    set((state) => ({
      sessions: state.sessions.filter((session) => session.id !== id),
      sessionCache: Object.fromEntries(
        Object.entries(state.sessionCache).filter(([key]) => key !== id)
      ),
      sessionLoadErrors: Object.fromEntries(
        Object.entries(state.sessionLoadErrors).filter(([key]) => key !== id)
      ),
      sessionSaveErrors: Object.fromEntries(
        Object.entries(state.sessionSaveErrors).filter(([key]) => key !== id)
      ),
      activeId: state.activeId === id ? null : state.activeId,
    }))
    return true
  } catch (error) {
    db.reportStorageError('delete session')(error)
    return false
  } finally {
    deletingSessions.delete(id)
    // 删除失败时保留会话，并保存停止生成后的最新状态。
    if (getSession(id)) {
      if (get().importingHistory) {
        unsavedSessions.add(id)
      } else {
        persist(id)
      }
    }
  }
}

export const stopReply = (sessionId: string) => getStreamController(sessionId)?.abort()

/**
 * 提交指定会话的最新草稿；null 表示新建会话。
 * 同步接收成功才清空草稿，附件原件由会话接管；保存失败仍通过保存入口重试。
 */
export const sendMessage = (targetSessionId: string | null) => {
  if (get().importingHistory || !get().ready) {
    return false
  }
  const targetProvider =
    targetSessionId !== null
      ? providerForSession(getSession(targetSessionId))
      : providerForSession({ providerId: getDraft(null).providerId })
  const prepared = prepareDraftMessage(
    getDraft(targetSessionId),
    useUploads.getState().tasks,
    targetProvider?.protocol ?? 'anthropic'
  )
  if (!prepared) {
    return false
  }
  const { text, files } = prepared
  const now = Date.now()
  let sessionId = targetSessionId
  if (
    sessionId !== null &&
    (deletingSessions.has(sessionId) || getStreamController(sessionId) || !getSession(sessionId))
  ) {
    return false
  }
  if (sessionId === null) {
    const session: Session = {
      id: createId(),
      title: '',
      createdAt: now,
      updatedAt: now,
      // 新对话可以在发送前先选提示词/模型/思考强度；草稿在创建会话时转成会话级覆盖。
      systemPromptId: getDraft(null).systemPromptId ?? null,
      providerId: getDraft(null).providerId ?? useSettings.getState().activeProviderId ?? null,
      thinkingEffort: getDraft(null).thinkingEffort ?? useSettings.getState().thinkingEffort,
      messages: [],
      rootMessageId: null,
    }
    sessionId = session.id
    touchSession(session.id)
    set((state) => ({
      sessions: [toSessionSummary(session), ...state.sessions],
      sessionCache: { ...state.sessionCache, [session.id]: session },
      activeId: session.id,
    }))
  }
  const current = getSession(sessionId)
  if (!current) {
    return false
  }
  const history = getVisibleMessages(current)
  const question: UserMessage = {
    id: createId(),
    role: 'user',
    content: text,
    files: files.map(({ id, serverId, name, size, isImage, mimeType }) => ({
      id,
      serverId,
      // 草稿附件已上传成功，每张图片都在上传前检查过长边，超限的已缩小。
      imageSizeChecked: isImage,
      name,
      size,
      isImage,
      mimeType,
    })),
    createdAt: now,
  }
  const reply = createReply(current)
  updateSession(sessionId, (session) => ({
    ...appendBranch(session, history.at(-1)?.id ?? null, [question, reply]),
    updatedAt: now,
  }))
  if (files.length > 0) {
    pendingFiles.set(sessionId, [
      ...(pendingFiles.get(sessionId) ?? []),
      ...files.map(({ id, blob }) => ({ id, blob })),
    ])
  }
  persist(sessionId)
  clearSentDraft(targetSessionId)
  void streamReply(sessionId, reply, { history, question })
  return true
}

/** 重新生成当前路径上的回答：在原问题下新增版本，不覆盖旧回答和后续对话。 */
export const regenerateReply = (sessionId: string, messageId?: string) => {
  if (get().importingHistory || deletingSessions.has(sessionId)) {
    return
  }
  const session = getSession(sessionId)
  if (!session || getStreamController(sessionId)) {
    return
  }
  const path = getVisibleMessages(session)
  const index =
    messageId === undefined ? path.length - 1 : path.findIndex((m) => m.id === messageId)
  const question = path[index - 1]
  if (question?.role !== 'user' || path[index]?.role !== 'assistant') {
    return
  }
  const history = path.slice(0, index - 1)
  const reply = createReply(session)
  updateSession(sessionId, (s) => ({
    ...appendBranch(s, question.id, [reply]),
    updatedAt: Date.now(),
  }))
  persist(sessionId)
  void streamReply(sessionId, reply, { history, question })
}

/** 编辑提问后新增同父版本，保留原文件；旧问题的所有回答与后续对话仍可切回。 */
export const editMessage = (sessionId: string, messageId: string, content: string): boolean => {
  if (get().importingHistory || deletingSessions.has(sessionId)) {
    return false
  }
  const session = getSession(sessionId)
  if (!session || getStreamController(sessionId)) {
    return false
  }
  const path = getVisibleMessages(session)
  const index = path.findIndex((message) => message.id === messageId)
  const previous = path[index]
  const text = content.trim()
  if (previous?.role !== 'user' || (!text && previous.files.length === 0)) {
    return false
  }
  const question: UserMessage = {
    id: createId(),
    role: 'user',
    content: text,
    files: previous.files,
    createdAt: Date.now(),
  }
  const reply = createReply(session)
  updateSession(sessionId, (s) => ({
    ...appendBranch(s, path[index - 1]?.id ?? null, [question, reply]),
    updatedAt: Date.now(),
  }))
  persist(sessionId)
  void streamReply(sessionId, reply, { history: path.slice(0, index), question })
  return true
}

export const selectMessageVersion = (sessionId: string, messageId: string) => {
  if (get().importingHistory || deletingSessions.has(sessionId)) {
    return
  }
  if (getStreamController(sessionId)) {
    return
  }
  updateSession(sessionId, (session) => selectVersion(session, messageId))
  persist(sessionId)
}

/** 继续最后一条未完成的回答：保留原消息与开关，仅将新流的内容追加到原块之后。 */
export const continueReply = (sessionId: string, messageId: string) => {
  if (get().importingHistory || deletingSessions.has(sessionId)) {
    return
  }
  const session = getSession(sessionId)
  if (!session || getStreamController(sessionId)) {
    return
  }
  const path = getVisibleMessages(session)
  const question = path.at(-2)
  const previous = path.at(-1)
  if (
    question?.role !== 'user' ||
    previous?.role !== 'assistant' ||
    previous.id !== messageId ||
    !canContinueReply(previous)
  ) {
    return
  }
  const { thinking, search } = useSettings.getState()
  const provider = providerForSession(session)
  const reply: AssistantMessage = {
    ...previous,
    // 未记录请求配置的回复，续写时使用本会话服务商的默认模型和当前开关。
    model: previous.model ?? modelForProvider(provider),
    thinking: previous.thinking ?? thinking,
    search: previous.search ?? search,
    status: 'pending',
    stopReason: undefined,
    stopDetails: undefined,
    error: undefined,
    // 续写是一次新的生成：重置计时与上一段用量，避免 TPS/首 token 沿用旧值。
    usage: undefined,
    usageProtocol: provider?.protocol ?? previous.usageProtocol,
    contextWindow: provider?.contextWindow ?? previous.contextWindow,
    firstTokenAt: undefined,
    completedAt: undefined,
    searchUsage: undefined,
    searchUsageProtocol: undefined,
  }
  updateReply(sessionId, reply)
  updateSession(sessionId, (s) => ({ ...s, updatedAt: Date.now() }))
  persist(sessionId)
  void streamReply(sessionId, reply, { history: path.slice(0, -2), question, prefix: previous })
}

/** 附件补传失败后重试：保留原回答位置，重新补传并请求 */
export const retryUpload = (sessionId: string, messageId: string) => {
  if (get().importingHistory || deletingSessions.has(sessionId)) {
    return
  }
  const session = getSession(sessionId)
  if (!session || getStreamController(sessionId)) {
    return
  }
  const path = getVisibleMessages(session)
  const index = path.findIndex((message) => message.id === messageId)
  const question = path[index - 1]
  const previous = path[index]
  if (
    question?.role !== 'user' ||
    previous?.role !== 'assistant' ||
    previous.error?.kind !== 'upload'
  ) {
    return
  }
  const reply: AssistantMessage = { ...previous, status: 'pending', error: undefined }
  updateReply(sessionId, reply)
  persist(sessionId)
  void streamReply(sessionId, reply, { history: path.slice(0, index - 1), question })
}

type Request = { history: Message[]; question: UserMessage; prefix?: AssistantMessage }

/**
 * 将 serverId 写回所有引用同一附件的消息。传入 null 会清除超限旧图的 ID，触发补传。
 * 尺寸标记随有效 ID 保存，因为本地保留的是原图，刷新后可以直接复用已检查的上传副本。
 */
const saveServerIds = (sessionId: string, serverIds: ReadonlyMap<string, string | null>) => {
  if (serverIds.size === 0) {
    return
  }
  updateSession(sessionId, (session) => ({
    ...session,
    messages: session.messages.map((message) =>
      message.role === 'user' && message.files.some((file) => serverIds.has(file.id))
        ? {
            ...message,
            files: message.files.map((file) => {
              const serverId = serverIds.get(file.id)
              return serverId === undefined
                ? file
                : { ...file, serverId, imageSizeChecked: file.isImage && serverId !== null }
            }),
          }
        : message
    ),
  }))
  persist(sessionId)
}

/**
 * 附件的服务端 id：已有直接用；正在上传的等待同一任务；否则读取本地原件补传。
 * 本地也没有原件（导入的文档附件只有元数据）时返回 null，该附件只展示、不进入请求。
 */
const ensureServerId = async (apiKey: string, file: FileAttachment): Promise<string | null> => {
  if (file.serverId) {
    return file.serverId
  }
  const task = useUploads.getState().tasks[file.id]
  if (task?.status === 'done') {
    return task.serverId
  }
  const blob = await db.loadFile(file.id)
  if (!blob) {
    return null
  }
  return uploadAttachment(apiKey, file.id, blob, file.name, file.isImage)
}

/** 用会话里的最新消息替换请求快照：重传前会重置附件的 serverId，快照必须跟着更新 */
const refreshRequest = (sessionId: string, request: Request): Request => {
  const session = getSession(sessionId)
  if (!session) {
    return request
  }
  const byId = new Map(session.messages.map((message) => [message.id, message]))
  const pick = <T extends Message>(message: T): T =>
    (byId.get(message.id) as T | undefined) ?? message
  return {
    history: request.history.map(pick),
    question: pick(request.question),
    prefix: request.prefix,
  }
}

/**
 * 发送前补齐附件的 serverId。
 * - 本轮提问的附件并行补齐，任一失败则整体失败，已成功的照常写回，重试时复用成功结果；
 * - 历史轮次（仅进入上下文的）中没有 serverId 的附件，多为导入的图片：从最新的消息往前逐张补传，
 *   失败静默跳过，该附件不进入本次请求，下次发送时再试。
 */
const prepareFiles = async (
  sessionId: string,
  request: Request,
  signal: AbortSignal,
  provider?: Provider
) => {
  const epoch = historyEpoch
  // 服务端判定 file_id 失效时会清掉会话里的 serverId，先用最新消息替换请求快照，
  // 否则快照里仍是旧 id，补传会直接复用它。
  request = refreshRequest(sessionId, request)
  // OpenAI 家族协议没有 Files API：附件由本地原件在请求前编码，不需要补传。
  if (provider && isOpenAIProtocol(provider.protocol)) {
    return {
      history: request.history,
      question: request.question,
      prefix: request.prefix,
    }
  }
  const apiKey = provider?.apiKey.trim() || useSettings.getState().apiKey || ''
  const serverIds = new Map<string, string>()
  // 停止生成立即生效；上传本身不取消（输入框与其他消息可能共用同一任务），完成后照常写回 serverId
  const aborted = new Promise<never>((_, reject) => {
    signal.addEventListener('abort', () => reject(getAbortReason(signal)), { once: true })
  })
  // 旧图片超限时先清除 ID，交给下方已有的附件补传流程。
  const files = [
    ...request.question.files,
    ...getContextRounds(request.history).flatMap(([user]) => user.files),
  ]
  const checked = await Promise.race([checkImageFileIds(files, signal), aborted])
  if (checked.size > 0) {
    saveServerIds(sessionId, checked)
    request = refreshRequest(sessionId, request)
  }
  const uploads = Promise.allSettled(
    request.question.files.map(async (file) => {
      const serverId = await ensureServerId(apiKey, file)
      if (serverId && serverId !== file.serverId) {
        serverIds.set(file.id, serverId)
      }
    })
  )
  void uploads.then(() => {
    if (epoch === historyEpoch) {
      saveServerIds(sessionId, serverIds)
    }
  })
  const results = await Promise.race([uploads, aborted])
  const failed = results.find((result) => result.status === 'rejected')
  if (failed) {
    throw failed.reason
  }

  const pending = new Map<string, FileAttachment>()
  for (const [user] of getContextRounds(request.history).reverse()) {
    for (const file of user.files) {
      if (!file.serverId && !serverIds.has(file.id) && !pending.has(file.id)) {
        pending.set(file.id, file)
      }
    }
  }
  for (const file of pending.values()) {
    throwIfAborted(signal)
    try {
      const serverId = await Promise.race([ensureServerId(apiKey, file), aborted])
      if (serverId) {
        serverIds.set(file.id, serverId)
        saveServerIds(sessionId, new Map([[file.id, serverId]]))
      }
    } catch {
      throwIfAborted(signal)
    }
  }

  // 用补齐后的会话重新取历史与提问，保证请求里都是 serverId
  const session = getSession(sessionId)
  const resolve = <T extends Message>(message: T): T =>
    (session?.messages.find((m) => m.id === message.id) as T | undefined) ?? message
  return {
    history: request.history.map(resolve),
    question: resolve(request.question),
    prefix: request.prefix,
  }
}

/** 本次请求实际会用到的服务端 file_id */
const collectServerFileIds = (request: Request): Set<string> => {
  const ids = new Set<string>()
  const add = (files: FileAttachment[]) => {
    for (const file of files) {
      if (file.serverId) {
        ids.add(file.serverId)
      }
    }
  }
  add(request.question.files)
  for (const [user] of getContextRounds(request.history)) {
    add(user.files)
  }
  return ids
}

/**
 * 服务端判定 file_id 失效时，清掉对应附件的 serverId 并丢弃旧的上传任务，
 * 下一次补齐会重新读取本地原件上传。报错里点名了 file_id 就只重置这些，
 * 没点名（如 invalid file_id）则重置本次请求用到的全部附件。
 */
const reuploadInvalidatedFiles = (sessionId: string, request: Request, error: unknown): boolean => {
  if (!(error instanceof ApiError) || !getFileErrorCode(error)) {
    return false
  }
  const mentioned = extractFileIds(error.message)
  // 重试时原始快照里还是上一轮已被清掉的 serverId，先换成会话里的最新消息
  const targets =
    mentioned.length > 0
      ? new Set(mentioned)
      : collectServerFileIds(refreshRequest(sessionId, request))
  const session = getSession(sessionId)
  if (targets.size === 0 || !session) {
    return false
  }
  const localIds: string[] = []
  const messages = session.messages.map((message) => {
    if (message.role !== 'user') {
      return message
    }
    let changed = false
    const files = message.files.map((file) => {
      if (!file.serverId || !targets.has(file.serverId)) {
        return file
      }
      localIds.push(file.id)
      changed = true
      return { ...file, serverId: null }
    })
    return changed ? { ...message, files } : message
  })
  if (localIds.length === 0) {
    return false
  }
  updateSession(sessionId, (current) => ({ ...current, messages }))
  // 上传任务里可能还留着同一个失效的 serverId，清掉后 ensureServerId 才会重新上传
  localIds.forEach(cancelUpload)
  persist(sessionId)
  return true
}

/** 重传前的退避等待；停止生成时立即返回，由调用方按已停止收尾 */
const waitForRetry = (attempt: number, signal: AbortSignal) =>
  new Promise<void>((resolve) => {
    function onAbort() {
      clearTimeout(timer)
      resolve()
    }
    const timer = setTimeout(
      () => {
        signal.removeEventListener('abort', onAbort)
        resolve()
      },
      FILE_RETRY_BASE_DELAY * 2 ** attempt
    )
    signal.addEventListener('abort', onAbort, { once: true })
  })

/**
 * 请求并消费流：先补齐附件的 serverId，再发请求；流式增量按动画帧刷新内存，完成、失败或停止后落盘。
 * 补传失败时回复记为 upload 错误，可重试。
 * 服务端判定 file_id 失效时重新补传后重发，退避重试且次数有上限，超过则按原始报错收尾。
 */
const streamReply = async (sessionId: string, initial: AssistantMessage, request: Request) => {
  const controller = new AbortController()
  if (!getSession(sessionId)?.title) {
    titleRequests.add(controller)
  }
  set((state) => ({ streaming: { ...state.streaming, [sessionId]: controller } }))
  let reply = initial
  let frame = 0
  const flush = () => {
    cancelAnimationFrame(frame)
    frame = 0
    updateReply(sessionId, reply)
  }
  streamFlushes.set(sessionId, flush)

  try {
    for (let attempt = 0; ; attempt += 1) {
      /** 附件补齐前出错属于上传失败，请求还没有发出 */
      let preparing = true
      let receivedContent = false
      try {
        const sessionForRequest = getSession(sessionId)
        const provider = providerForSession(sessionForRequest)
        const prepared = await prepareFiles(sessionId, request, controller.signal, provider)
        preparing = false
        const systemPromptId = sessionForRequest?.systemPromptId ?? null
        const effort = sessionForRequest?.thinkingEffort ?? useSettings.getState().thinkingEffort
        const openAI = isOpenAIProtocol(provider?.protocol ?? 'anthropic')
        // 手动压缩：截止点之后的消息按原文发送，更早的历史用摘要替代。
        const compacted = applyCompaction(prepared.history, sessionForRequest?.compaction)
        const messages = toRequestMessages(
          compacted.history,
          prepared.question,
          prepared.prefix,
          initial.thinking ?? false,
          openAI
        )
        const baseSystem = getSystemPromptContent(systemPromptId).trim() || SYSTEM_PROMPT
        let system = compacted.summary
          ? `${baseSystem}\n\n以下是本次对话早前内容的压缩摘要，请在后续回答中继续遵守其中的事实与约定：\n${compacted.summary}`
          : baseSystem
        let searchPrelude: MessageStreamEvent[] = []
        const searchEnabled = initial.search ?? false
        const searchQuery = prepared.question.content.trim()
        // 智能搜索按需生效：本地先过掉闲聊、图片评价、写作/代码等，
        // 只有明确依赖外部实时信息时才把搜索工具交给模型或做搜索预取。
        const searchRequested = searchEnabled && shouldSearchQuery(searchQuery)
        // OpenAI 兼容端点不会执行 DeepSeek 的 deepseek_web_search 服务端工具；
        // 先用配置好的 DeepSeek 官方服务商搜索，再把资料拼进主模型提示词。
        if (searchRequested && provider && isOpenAIProtocol(provider.protocol)) {
          const deepSeek = getDeepSeekProvider()
          if (deepSeek) {
            try {
              const searched = await searchWithDeepSeek(
                deepSeek,
                searchQuery,
                controller.signal,
                Boolean(initial.thinking)
              )
              searchPrelude = searched.events
              if (searched.usage) {
                reply = {
                  ...reply,
                  searchUsage: searched.usage,
                  searchUsageProtocol: 'anthropic',
                }
              }
              const context = searchContextFor(searched.sources)
              if (context) {
                system = `${system}\n\n${context}`
              }
            } catch (error) {
              if (controller.signal.aborted) {
                throw error
              }
              searchPrelude = failedSearchEvents(searchQuery)
            }
          } else {
            searchPrelude = failedSearchEvents(searchQuery)
          }
        }
        // OpenAI 协议：把本次请求里的本地图片/文本附件编码成请求体
        const openAIFiles = openAI
          ? await buildOpenAIFilePayloads(
              messages,
              [
                ...prepared.history.flatMap((message) =>
                  message.role === 'user' ? message.files : []
                ),
                ...prepared.question.files,
              ],
              controller.signal
            )
          : undefined
        const events = streamMessage(
          provider?.apiKey.trim() || useSettings.getState().apiKey || '',
          {
            model: initial.model ?? modelForProvider(provider),
            // 本对话有覆盖提示词时用覆盖项，否则用全局默认；留空则保持内置身份说明。
            system,
            messages,
            thinking: { type: initial.thinking ? 'enabled' : 'disabled' },
            // 开启思考时始终携带官方 effort 档位，默认 high。
            ...(initial.thinking ? { output_config: { effort } } : {}),
            tools: serverTools(searchRequested),
            ...(titleRequests.has(controller) ? { title: { enabled: true } } : {}),
          },
          controller.signal,
          provider,
          openAIFiles
        )
        const blockIndexes = new Map<number, number>()
        const consume = (event: MessageStreamEvent, main: boolean) => {
          receivedContent ||= event.type === 'content_block_start'
          // TPS 从主模型首个内容块开始计时；搜索预取和请求排队不算。
          if (
            main &&
            reply.firstTokenAt === undefined &&
            ((event.type === 'content_block_start' &&
              (event.content_block.type === 'text' || event.content_block.type === 'thinking')) ||
              (event.type === 'content_block_delta' &&
                (event.delta.type === 'text_delta' || event.delta.type === 'thinking_delta')))
          ) {
            reply = { ...reply, firstTokenAt: Date.now() }
          }
          if (
            event.type === 'message_delta' &&
            (event.delta.stop_reason === 'end_turn' || event.delta.stop_reason === 'max_tokens') &&
            event.delta.title?.trim() &&
            titleRequests.has(controller) &&
            !controller.signal.aborted &&
            !get().importingHistory
          ) {
            const title = event.delta.title.trim()
            updateSession(sessionId, (session) => (session.title ? session : { ...session, title }))
            titleRequests.delete(controller)
          }
          reply = applyEvent(reply, event, Date.now(), blockIndexes)
          if (document.visibilityState === 'hidden') {
            flush()
          } else {
            frame ||= requestAnimationFrame(flush)
          }
        }
        for (const event of searchPrelude) {
          consume(event, false)
        }
        for await (const event of events) {
          consume(event, true)
        }
        reply = settleReply(reply, 'done', Date.now())
        break
      } catch (error) {
        if (controller.signal.aborted) {
          reply = settleReply(reply, 'stopped', Date.now())
          break
        }
        if (preparing) {
          reply = settleReply(reply, 'error', Date.now(), {
            kind: 'upload',
            message: '',
            localMessage: describeUploadError(error),
            retryable: isRetryableApiError(error),
          })
          break
        }
        // 附件失效：重新补传后重发。收到过内容块（含丢弃的客户端工具）后不自动重发。
        if (
          attempt < FILE_RETRY_LIMIT &&
          !receivedContent &&
          reuploadInvalidatedFiles(sessionId, request, error)
        ) {
          await waitForRetry(attempt, controller.signal)
          if (controller.signal.aborted) {
            reply = settleReply(reply, 'stopped', Date.now())
            break
          }
          continue
        }
        if (error instanceof ApiError && error.kind === 'interrupted' && reply.stopReason) {
          // 已收到 message_delta 的结束原因，只是缺了结尾的 message_stop
          reply = settleReply(reply, 'done', Date.now())
        } else if (error instanceof ApiError) {
          reply = settleReply(reply, 'error', Date.now(), {
            kind: error.kind,
            message: error.message,
            status: error.status,
            localMessage: error.localMessage,
            code: error.code,
            type: error.type,
            raw: error.raw,
          })
        } else {
          reply = settleReply(reply, 'error', Date.now(), {
            kind: 'protocol',
            message: error instanceof Error ? error.message : String(error),
          })
        }
        break
      }
    }
  } finally {
    titleRequests.delete(controller)
    streamFlushes.delete(sessionId)
    cancelAnimationFrame(frame)
    updateReply(sessionId, reply)
    set((state) => ({
      streaming: Object.fromEntries(
        Object.entries(state.streaming).filter(([id]) => id !== sessionId)
      ),
    }))
    persist(sessionId)
  }
}
