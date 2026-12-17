import {
  Fragment,
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { useIsMobile } from '../../app/viewport.js'
import { useTranslate } from '../../i18n/index.js'
import {
  buildMessageVersions,
  getVisibleMessages,
  type MessageVersions,
} from '../../services/chat/branches.js'
import { compactionCutoffIndex } from '../../services/chat/compaction.js'
import { clearSessionCompaction, selectMessageVersion } from '../../services/chat/store.js'
import type { Session, SessionCompaction } from '../../services/chat/types.js'
import { showToast } from '../base/toastState.js'
import { closeSearchPanel } from '../search/searchPanelState.js'
import { AssistantMessage } from './AssistantMessage.js'
import { ScrollToBottomContext } from './scrollContext.js'
import { UserMessage } from './UserMessage.js'
import { highlightMessageSearch } from './messageSearchHighlight.js'
import { closeMessageSearch } from './messageSearchState.js'
import { registerMessageSearchNavigate, type MessageSearchTarget } from './messageSearchNavigate.js'
import type { Message } from '../../services/chat/types.js'

/**
 * 会话共用可重试的附件上传失败入口，覆盖当前提问与历史消息中的附件。
 * 点击后按失败的回答重新补传附件并请求。
 */
const getUploadRetryId = (messages: Message[], streaming: boolean) => {
  const last = messages.at(-1)
  return !streaming &&
    last?.role === 'assistant' &&
    last.status === 'error' &&
    last.error?.kind === 'upload' &&
    last.error.retryable
    ? last.id
    : null
}
import styles from './MessageList.module.css'

/** 距底部小于该值时视为在底部，流式内容增长时跟随 */
const STICKY_THRESHOLD = 40
/** 首次进入长会话只挂载末尾这些消息；更早的在滚到顶部时按批展开。 */
const INITIAL_WINDOW = 8
/** 每批少渲染几条，避免一次挂载大量 Markdown 造成掉帧。 */
const WINDOW_BATCH = 6
/** 距离顶部小于该值时加载上一批，留出提前量避免看到空白。 */
const LOAD_OLDER_THRESHOLD = 600
/** 两批之间至少间隔这么久，防止快速上翻时连续同步渲染多批。 */
const LOAD_OLDER_COOLDOWN_MS = 140
/** 回到底部后稍等再收缩窗口，避免刚停住就卸载大量历史消息造成抖动。 */
const COMPACT_AFTER_BOTTOM_MS = 80
/** 停在中间时保留视口上下各多少条消息，其余卸载。 */
const KEEP_ABOVE = 10
const KEEP_BELOW = 12
/** 向下滚到窗口边缘时一次补多少条新消息。 */
const NEWER_BATCH = 10
/** 距渲染窗口底部还有这么多像素时就开始补载，避免惯性撞到窗口边界再停顿。 */
const NEWER_PREFETCH_MIN = 480
const NEWER_PREFETCH_FACTOR = 1.25
/** 离会话末尾只剩这些消息时直接全部挂载，不再保留“假底部”。 */
const TAIL_FULL_MARGIN = 8
/** 上翻补载历史时，最多再保留视口首条之后这么多条较新消息，防止长距离上翻把 DOM 拉大。 */
const LIVE_TAIL_BELOW = 16
/** 停止滚动后稍等再收缩双向窗口，避免拖动过程中卸载内容。 */
const TRIM_AFTER_SCROLL_MS = 240
/** 搜索定位时命中行前后额外挂载的上下文消息数。 */
const SEARCH_CONTEXT_BEFORE = 3
const SEARCH_CONTEXT_AFTER = 5
const EMPTY_VERSIONS: MessageVersions = { ids: [], index: -1 }

/** 找到视口顶部第一条消息，作为窗口变化时的位置锚点。 */
const firstVisibleMessage = (scroll: HTMLElement) => {
  const rootRect = scroll.getBoundingClientRect()
  for (const element of scroll.querySelectorAll<HTMLElement>('[data-message-id]')) {
    if (element.getBoundingClientRect().bottom > rootRect.top + 1) {
      return element
    }
  }
  return null
}

/** 压缩截止点：显示摘要预览与撤销入口，不删除原始消息 */
const CompactionDivider = ({
  sessionId,
  compaction,
  count,
}: {
  sessionId: string
  compaction: SessionCompaction
  count: number
}) => {
  const t = useTranslate()
  const [open, setOpen] = useState(false)
  return (
    <div className={styles.compactionDivider}>
      <div className={styles.compactionLine} />
      <div className={styles.compactionHeader}>
        <span>{t('compactionDivider', { count })}</span>
        <button
          type="button"
          className={styles.compactionAction}
          onClick={() => setOpen((value) => !value)}
        >
          {open ? t('compactionHideSummary') : t('compactionViewSummary')}
        </button>
        <button
          type="button"
          className={styles.compactionAction}
          onClick={() => {
            clearSessionCompaction(sessionId)
            showToast({ key: 'compactionCleared' })
          }}
        >
          {t('usageUndoCompress')}
        </button>
      </div>
      {open ? <div className={styles.compactionBody}>{compaction.summary}</div> : null}
      <div className={styles.compactionLine} />
    </div>
  )
}

/**
 * 历史消息只在结构、版本或忙碌状态变化时重绘。
 * 流式增量只更新最后一条，messages 数组里除末条外的引用保持不变，
 * 因此这里可以跳过整段历史，避免每帧重新协调上千条消息。
 */
const HistoryRows = memo(function HistoryRows({
  sessionId,
  messages,
  startIndex,
  lastIndex,
  retryUploadId,
  versions,
  cutoffIndex,
  compaction,
  onSelectVersion,
  onStopFollowing,
}: {
  sessionId: string
  messages: Message[]
  /** messages[0] 在整个分支里的下标；窗口只渲染末尾一段，但 isFirst/isLast 仍按完整分支判断 */
  startIndex: number
  lastIndex: number
  retryUploadId: string | null
  versions: ReadonlyMap<string, MessageVersions>
  cutoffIndex: number
  compaction?: SessionCompaction
  onSelectVersion: (messageId: string, anchorTop: number) => void
  onStopFollowing: () => void
}) {
  return messages.map((message, index) => {
    const absoluteIndex = startIndex + index
    return (
      <Fragment key={message.id}>
        {message.role === 'user' ? (
          <UserMessage
            sessionId={sessionId}
            message={message}
            retryUploadId={retryUploadId}
            isFirst={absoluteIndex === 0}
            isLast={absoluteIndex === lastIndex || absoluteIndex === lastIndex - 1}
            busy={false}
            versions={versions.get(message.id) ?? EMPTY_VERSIONS}
            onSelectVersion={onSelectVersion}
            onStopFollowing={onStopFollowing}
          />
        ) : (
          <AssistantMessage
            sessionId={sessionId}
            message={message}
            isLast={absoluteIndex === lastIndex}
            streaming={false}
            busy={false}
            versions={versions.get(message.id) ?? EMPTY_VERSIONS}
            onSelectVersion={onSelectVersion}
          />
        )}
        {absoluteIndex === cutoffIndex && compaction ? (
          <CompactionDivider
            sessionId={sessionId}
            compaction={compaction}
            count={absoluteIndex + 1}
          />
        ) : null}
      </Fragment>
    )
  })
})

export const MessageList = ({
  session,
  streaming,
  footer,
}: {
  session: Session
  streaming: boolean
  footer: React.ReactNode
}) => {
  const isMobile = useIsMobile()
  const scrollRef = useRef<HTMLDivElement>(null)
  const contentRef = useRef<HTMLDivElement>(null)
  const stickyRef = useRef(true)
  const scrollTopRef = useRef(0)
  /** 程序滚动刚写入的值；scroll 事件里据此跳过自己触发的那些，少做一次强制布局。 */
  const autoScrollRef = useRef({ top: -1, at: 0 })
  /** ResizeObserver 已经拿到的尺寸，scroll 事件里不再重复读取 scrollHeight 触发强制布局。 */
  const metricsRef = useRef({ height: 0, client: 0 })
  /**
   * 单条消息的实测高度。图片/字体/代码块晚一步撑高时，如果这条消息完全在视口上方，
   * 就按高度差补 scrollTop，等价于原生列表的滚动锚定，避免视口里的内容被顶走。
   * 只记录元素对象首次测量值；窗口重新挂载时以新元素为基线，避免和加载补偿重复修正。
   */
  const messageHeightsRef = useRef(new WeakMap<HTMLElement, { id: string; height: number }>())
  /** 只观察当前挂载的消息；窗口卸载的节点要 unobserve，避免长会话反复翻页时积累观察目标。 */
  const observedMessagesRef = useRef(new Set<HTMLElement>())
  const messageObserverRef = useRef<ResizeObserver | null>(null)
  const messageWidthRef = useRef(0)
  const restoreScrollRef = useRef<{ messageId: string; top: number } | null>(null)
  const messages = getVisibleMessages(session)
  const messagesRef = useRef(messages)
  messagesRef.current = messages
  // 长会话先只挂载末尾一小段：切换会话时不必一次解析上百条 Markdown，
  // 也避免满屏 DOM 让长按、菜单和设置页的样式/布局工作变重。
  const [windowStart, setWindowStart] = useState(() =>
    Math.max(0, messages.length - INITIAL_WINDOW)
  )
  /**
   * 搜索命中很早的消息时只挂载命中附近的一段，避免为了看一条旧消息
   * 把中间上百条历史全部重新解析；null 表示一直渲染到最新。
   */
  const [windowEnd, setWindowEnd] = useState<number | null>(null)
  /** 停在会话中间时的窗口右端；null 表示一直渲染到最新。搜索窗口优先。 */
  const [tailEnd, setTailEnd] = useState<number | null>(null)
  const start = Math.min(windowStart, Math.max(0, messages.length - 1))
  const startRef = useRef(start)
  startRef.current = start
  const renderEnd = Math.min(
    messages.length - 1,
    Math.max(start, windowEnd ?? tailEnd ?? messages.length - 1)
  )
  const renderEndRef = useRef(renderEnd)
  renderEndRef.current = renderEnd
  const windowEndRef = useRef(windowEnd)
  windowEndRef.current = windowEnd
  const tailEndRef = useRef(tailEnd)
  tailEndRef.current = tailEnd
  /** 聚焦窗口没有包含最后一条消息时，最后一条不参与渲染。 */
  const tailRendered = renderEnd === messages.length - 1
  /** 上翻补载前记录的视口锚点；布局后用它的内容坐标差补偿，不受提交前继续滚动影响。 */
  const olderRestoreRef = useRef<{
    height: number
    anchor: { messageId: string; contentTop: number } | null
  } | null>(null)
  const loadingOlderRef = useRef(false)
  const olderCooldownRef = useRef(0)
  const loadingNewerRef = useRef(false)
  const newerCooldownRef = useRef(0)
  const compactTimerRef = useRef(0)
  const trimTimerRef = useRef(0)
  /** 收缩窗口上方时用当前仍保留的消息做锚点，渲染后补偿 scrollTop。 */
  const trimAnchorRef = useRef<{ messageId: string; top: number } | null>(null)
  /** 向下补载较新消息后短暂禁止收缩，避免刚补的窗口又被裁掉。 */
  const suppressTrimUntilRef = useRef(0)
  /** 分支切换后先锚定被点击的版本控件；窗口/底部空白需要额外渲染时保留到下一次提交。 */
  const [versionSwitchToken, setVersionSwitchToken] = useState(0)
  const pendingVersionSwitchRef = useRef(false)
  const versionAnchorAttemptsRef = useRef(0)
  const versionAnchorFrameRef = useRef(0)
  const [branchPad, setBranchPad] = useState(0)
  const branchPadRef = useRef(0)
  branchPadRef.current = branchPad
  const resetWindowRef = useRef(false)
  /** 窗口整体替换时浏览器可能把 scrollTop 复位到 0，短时间禁止把这件事当成“滚到顶部”。 */
  const suppressOlderUntilRef = useRef(0)
  // 流式时只有最后一条消息的对象会变；复用历史数组的引用，
  // 让 memo 化的 HistoryRows 跳过窗口内历史消息的协调。
  const historyRef = useRef<{ start: number; messages: Message[] }>({
    start: -1,
    messages: [],
  })
  const historyLength = Math.max(0, (tailRendered ? renderEnd : renderEnd + 1) - start)
  let history = historyRef.current.messages
  if (
    historyRef.current.start !== start ||
    history.length !== historyLength ||
    history.some((message, index) => message !== messages[start + index])
  ) {
    history = messages.slice(start, tailRendered ? -1 : renderEnd + 1)
    historyRef.current = { start, messages: history }
  }
  const [previousVersions, setPreviousVersions] = useState(() =>
    buildMessageVersions(session, new Map())
  )
  const versions = useMemo(
    () => buildMessageVersions(session, previousVersions),
    [session, previousVersions]
  )
  if (versions !== previousVersions) {
    setPreviousVersions(versions)
  }
  const lastMessageId = messages.at(-1)?.id
  const [atBottom, setAtBottom] = useState(true)
  const atBottomRef = useRef(true)
  const followFrame = useRef(0)
  const streamingRef = useRef(streaming)
  streamingRef.current = streaming
  const updateAtBottom = useCallback((value: boolean) => {
    if (atBottomRef.current !== value) {
      atBottomRef.current = value
      setAtBottom(value)
    }
  }, [])
  /** 直接贴底：初次进入会话或“回到最新”按钮使用 */
  const jumpToBottom = useCallback(() => {
    cancelAnimationFrame(followFrame.current)
    followFrame.current = 0
    const el = scrollRef.current
    if (el) {
      el.scrollTop = el.scrollHeight
      scrollTopRef.current = el.scrollTop
      autoScrollRef.current = { top: el.scrollTop, at: Date.now() }
    }
    updateAtBottom(true)
  }, [updateAtBottom])
  /**
   * 非流式（切换会话、图片/代码块加载后）直接贴底，底部不会因为后续布局变化慢慢追；
   * 流式时按帧小步逼近，避免每新增一行就整行上顶。
   */
  const scrollToBottom = useCallback(() => {
    const el = scrollRef.current
    if (!el || !stickyRef.current) {
      return
    }
    updateAtBottom(true)
    if (!streamingRef.current) {
      cancelAnimationFrame(followFrame.current)
      followFrame.current = 0
      el.scrollTop = el.scrollHeight
      scrollTopRef.current = el.scrollTop
      autoScrollRef.current = { top: el.scrollTop, at: Date.now() }
      return
    }
    if (followFrame.current) {
      return
    }
    const step = () => {
      const element = scrollRef.current
      if (!element || !stickyRef.current) {
        followFrame.current = 0
        return
      }
      const target = element.scrollHeight - element.clientHeight
      const gap = target - element.scrollTop
      if (gap <= 0.5) {
        element.scrollTop = target
        scrollTopRef.current = element.scrollTop
        autoScrollRef.current = { top: element.scrollTop, at: Date.now() }
        followFrame.current = 0
        return
      }
      // 大缺口（新消息、大块插入）直接贴底；小缺口平滑跟随，单帧最多 6px。
      if (gap > element.clientHeight * 1.5) {
        element.scrollTop = target
        scrollTopRef.current = element.scrollTop
        autoScrollRef.current = { top: element.scrollTop, at: Date.now() }
        followFrame.current = 0
        return
      }
      element.scrollTop = element.scrollTop + Math.max(1, Math.min(6, gap * 0.22))
      scrollTopRef.current = element.scrollTop
      autoScrollRef.current = { top: element.scrollTop, at: Date.now() }
      followFrame.current = requestAnimationFrame(step)
    }
    followFrame.current = requestAnimationFrame(step)
  }, [updateAtBottom])
  /** 回到底部后收缩窗口：卸载上方历史，降低侧栏/设置等操作时的 DOM 与布局开销。 */
  const compactToTail = useCallback(() => {
    compactTimerRef.current = 0
    if (!stickyRef.current || windowEndRef.current !== null) {
      return
    }
    const target = Math.max(0, messagesRef.current.length - INITIAL_WINDOW)
    // 窗口已经不超过末尾一小段且没有尾部限制时无需处理。
    if (startRef.current >= target && tailEndRef.current === null) {
      return
    }
    suppressOlderUntilRef.current = Date.now() + 140
    loadingOlderRef.current = false
    olderRestoreRef.current = null
    restoreScrollRef.current = null
    pendingVersionSwitchRef.current = false
    cancelAnimationFrame(versionAnchorFrameRef.current)
    window.clearTimeout(trimTimerRef.current)
    trimTimerRef.current = 0
    branchPadRef.current = 0
    setBranchPad(0)
    resetWindowRef.current = true
    setTailEnd(null)
    setWindowStart(target)
  }, [])

  /** 用户点“回到最新”时滚到底部并收缩窗口；搜索聚焦窗口也一并退出。 */
  const forceScrollToBottom = useCallback(() => {
    stickyRef.current = true
    restoreScrollRef.current = null
    pendingVersionSwitchRef.current = false
    cancelAnimationFrame(versionAnchorFrameRef.current)
    branchPadRef.current = 0
    setBranchPad(0)
    window.clearTimeout(compactTimerRef.current)
    compactTimerRef.current = 0
    window.clearTimeout(trimTimerRef.current)
    trimTimerRef.current = 0
    const target = Math.max(0, messagesRef.current.length - INITIAL_WINDOW)
    // 窗口已经只剩末尾一小段且没有尾部限制：直接贴底，不必触发一次重渲染。
    if (
      windowEndRef.current === null &&
      tailEndRef.current === null &&
      startRef.current >= target
    ) {
      jumpToBottom()
      return
    }
    suppressOlderUntilRef.current = Date.now() + 120
    resetWindowRef.current = true
    setWindowEnd(null)
    setTailEnd(null)
    setWindowStart(target)
  }, [jumpToBottom])
  useLayoutEffect(() => {
    if (!resetWindowRef.current) {
      return
    }
    resetWindowRef.current = false
    jumpToBottom()
  }, [jumpToBottom, windowEnd, windowStart])
  /** 展开长用户消息时先暂停贴底，避免 ResizeObserver 把列表拉回底部 */
  const stopFollowing = useCallback(() => {
    stickyRef.current = false
    updateAtBottom(false)
  }, [updateAtBottom])

  /** 滚到顶部附近时向前展开一批；展开前记录高度，渲染后补偿 scrollTop，避免视口跳动。 */
  const loadOlder = useCallback(() => {
    // 搜索聚焦窗口本身不从顶部继续展开；跨窗口跳转的 scrollTop 变化也不能当成用户滚到顶部。
    if (
      startRef.current === 0 ||
      windowEndRef.current !== null ||
      loadingOlderRef.current ||
      navigatingRef.current ||
      Date.now() < suppressOlderUntilRef.current ||
      Date.now() < olderCooldownRef.current
    ) {
      return
    }
    const el = scrollRef.current
    if (!el) {
      return
    }
    loadingOlderRef.current = true
    olderCooldownRef.current = Date.now() + LOAD_OLDER_COOLDOWN_MS
    const rootRect = el.getBoundingClientRect()
    const anchorElement = firstVisibleMessage(el)
    const anchor = anchorElement
      ? {
          messageId: anchorElement.dataset.messageId ?? '',
          contentTop: anchorElement.getBoundingClientRect().top - rootRect.top + el.scrollTop,
        }
      : null
    olderRestoreRef.current = { height: el.scrollHeight, anchor }
    const anchorId = anchor?.messageId
    if (anchorId) {
      const all = messagesRef.current
      const anchorIndex = all.findIndex((message) => message.id === anchorId)
      const last = all.length - 1
      if (anchorIndex >= 0) {
        // 同时裁掉视口下方较远的新消息；补偿只看锚点上方插入的高度，所以下侧删除不会挪动视口。
        setTailEnd((value) => {
          const candidate = Math.min(last, anchorIndex + LIVE_TAIL_BELOW)
          if (candidate >= last) {
            return null
          }
          return value !== null && value <= candidate ? value : candidate
        })
      }
    }
    setWindowStart((value) => Math.max(0, value - WINDOW_BATCH))
  }, [])

  useLayoutEffect(() => {
    const restore = olderRestoreRef.current
    const el = scrollRef.current
    loadingOlderRef.current = false
    if (!restore || !el) {
      return
    }
    olderRestoreRef.current = null
    if (restore.anchor) {
      const node = el.querySelector<HTMLElement>(
        `[data-message-id="${CSS.escape(restore.anchor.messageId)}"]`
      )
      if (node) {
        // 锚点的内容坐标差 = 上方新插入的高度。用提交时的 scrollTop 加上它，
        // 既保留用户在触发到提交之间继续滚动的那一段，也不受同时裁掉下方消息影响。
        const rootRect = el.getBoundingClientRect()
        const contentTop = node.getBoundingClientRect().top - rootRect.top + el.scrollTop
        el.scrollTop = Math.max(0, el.scrollTop + contentTop - restore.anchor.contentTop)
        scrollTopRef.current = el.scrollTop
        autoScrollRef.current = { top: el.scrollTop, at: Date.now() }
        return
      }
    }
    // 锚点消息被窗口移除（极端情况）：退回整段高度差补偿。
    el.scrollTop = Math.max(0, el.scrollTop + (el.scrollHeight - restore.height))
    scrollTopRef.current = el.scrollTop
    autoScrollRef.current = { top: el.scrollTop, at: Date.now() }
  }, [start])

  /** 向下滚到窗口右端时再挂载一批较新的消息；不改变 scrollTop。 */
  const loadNewer = useCallback(() => {
    if (
      windowEndRef.current !== null ||
      navigatingRef.current ||
      loadingNewerRef.current ||
      Date.now() < newerCooldownRef.current
    ) {
      return
    }
    const current = tailEndRef.current
    if (current === null) {
      return
    }
    const last = messagesRef.current.length - 1
    if (current >= last) {
      return
    }
    loadingNewerRef.current = true
    newerCooldownRef.current = Date.now() + LOAD_OLDER_COOLDOWN_MS
    suppressTrimUntilRef.current = Date.now() + 600
    // 接近会话末尾时一次性补完整段，滚动到底不会再撞到临时窗口边界。
    if (last - current <= NEWER_BATCH + TAIL_FULL_MARGIN) {
      setTailEnd(null)
    } else {
      setTailEnd(current + NEWER_BATCH)
    }
    loadingNewerRef.current = false
  }, [])

  /**
   * 分支切换后保持被点击版本控件的视口位置：
   * - 分支变短时旧窗口可能不再包含该消息，先把它放回窗口；
   * - 新分支在该消息处结束时滚动高度不足，补底部空白再定位；
   * - 内容尺寸后续变化（图片/代码/字体）时可由 ResizeObserver 再次校准。
   */
  const applyVersionAnchor = useCallback(() => {
    const anchor = restoreScrollRef.current
    const scroll = scrollRef.current
    if (!anchor || !scroll) {
      return
    }
    const all = messagesRef.current
    const index = all.findIndex((message) => message.id === anchor.messageId)
    if (index < 0) {
      restoreScrollRef.current = null
      pendingVersionSwitchRef.current = false
      return
    }
    if (index < startRef.current) {
      suppressOlderUntilRef.current = Date.now() + 140
      loadingOlderRef.current = false
      olderRestoreRef.current = null
      setWindowStart(Math.max(0, index - 3))
      return
    }
    if (index > renderEndRef.current) {
      suppressOlderUntilRef.current = Date.now() + 140
      const end = Math.min(all.length - 1, index + SEARCH_CONTEXT_AFTER)
      if (windowEndRef.current !== null) {
        setWindowEnd(end)
      } else {
        setTailEnd(end >= all.length - 1 ? null : end)
      }
      return
    }
    const switcher = scroll.querySelector<HTMLElement>(
      `[data-message-version="${CSS.escape(anchor.messageId)}"]`
    )
    if (!switcher) {
      if (versionAnchorAttemptsRef.current < 3) {
        versionAnchorAttemptsRef.current += 1
        cancelAnimationFrame(versionAnchorFrameRef.current)
        versionAnchorFrameRef.current = requestAnimationFrame(() => {
          versionAnchorFrameRef.current = 0
          setVersionSwitchToken((value) => value + 1)
        })
      } else {
        restoreScrollRef.current = null
        pendingVersionSwitchRef.current = false
      }
      return
    }
    const rootRect = scroll.getBoundingClientRect()
    const contentTop = switcher.getBoundingClientRect().top - rootRect.top + scroll.scrollTop
    // anchor.top 是点击时的视口坐标；先换算成滚动容器内部坐标，再求目标 scrollTop。
    const desired = Math.max(0, contentTop - (anchor.top - rootRect.top))
    const max = scroll.scrollHeight - scroll.clientHeight
    if (desired > max + 1) {
      const extra = Math.ceil(desired - max)
      if (branchPadRef.current < extra) {
        branchPadRef.current = extra
        setBranchPad(extra)
      }
      return
    }
    scroll.scrollTop = desired
    scrollTopRef.current = scroll.scrollTop
    autoScrollRef.current = { top: scroll.scrollTop, at: Date.now() }
    // 锚点先保留：后一帧的尺寸变化还可以再校准；用户主动滚动或产生新消息时清除。
    queueMicrotask(() => {
      pendingVersionSwitchRef.current = false
    })
  }, [])

  /**
   * 搜索定位：目标在窗口外时先展开；滚动在 layoutEffect 里做，
   * 保证 DOM 已提交、位置不再被“加载更早消息”的补偿逻辑改写。
   */
  const navigationRef = useRef<MessageSearchTarget | null>(null)
  const navigatingRef = useRef(false)
  const navigationClearTimer = useRef(0)
  const navigationTokenRef = useRef(0)
  const navigationTimersRef = useRef<number[]>([])
  const deferInitialScrollRef = useRef(false)
  const [navigationVersion, setNavigationVersion] = useState(0)
  /** 把命中行放到视口偏上约 30% 的位置，而不是只把整条消息居中。 */
  const pinpoint = useCallback((target: MessageSearchTarget, initial: boolean) => {
    const root = scrollRef.current
    const element = root?.querySelector<HTMLElement>(
      `[data-message-id="${CSS.escape(target.messageId)}"]`
    )
    if (!root || !element) {
      return false
    }
    // 命中的长用户消息如果处于折叠状态，先展开再量位置，否则滚到了也被 max-height 裁掉。
    const collapsedBubble = element.querySelector<HTMLElement>('[class*="bubbleCollapsed"]')
    if (collapsedBubble) {
      collapsedBubble.querySelector<HTMLElement>('[class*="expandButton"]')?.click()
      return false
    }
    const range = highlightMessageSearch(element, target.query, target.occurrence)
    element.classList.add('ds-message-search-hit')
    if (range) {
      const rootRect = root.getBoundingClientRect()
      const rect = range.getBoundingClientRect()
      const desired = Math.max(56, root.clientHeight * 0.3)
      const offset = rect.top - rootRect.top
      // 浏览器在窗口切换后可能晚一点才完成最终布局；第二次校准时再按实际位置修正。
      if (Math.abs(offset - desired) > 20) {
        root.scrollTop = Math.max(0, root.scrollTop + offset - desired)
      }
    } else if (initial) {
      element.scrollIntoView({ block: 'center' })
    }
    scrollTopRef.current = root.scrollTop
    autoScrollRef.current = { top: root.scrollTop, at: Date.now() }
    window.clearTimeout(navigationClearTimer.current)
    navigationClearTimer.current = window.setTimeout(() => {
      navigatingRef.current = false
    }, 80)
    return true
  }, [])
  const navigateSearch = useCallback(
    (target: MessageSearchTarget) => {
      const all = messagesRef.current
      const index = all.findIndex((message) => message.id === target.messageId)
      if (index < 0) {
        return
      }
      // 搜索定位优先：取消尚未完成的分支锚点校准和临时底部空白。
      restoreScrollRef.current = null
      pendingVersionSwitchRef.current = false
      cancelAnimationFrame(versionAnchorFrameRef.current)
      window.clearTimeout(compactTimerRef.current)
      compactTimerRef.current = 0
      window.clearTimeout(trimTimerRef.current)
      trimTimerRef.current = 0
      branchPadRef.current = 0
      setBranchPad(0)
      window.clearTimeout(navigationClearTimer.current)
      for (const timer of navigationTimersRef.current) {
        window.clearTimeout(timer)
      }
      navigationTimersRef.current = []
      const token = (navigationTokenRef.current += 1)
      navigatingRef.current = true
      navigationRef.current = target
      const windowChanged = index < startRef.current || index > renderEndRef.current
      // 换窗口后浏览器可能还要过一会儿才拿到最终布局；先等第一次延时校准，
      // 避免按临时高度滚到一个位置又跳回来。
      deferInitialScrollRef.current = windowChanged
      if (windowChanged) {
        // 只挂载命中附近的一段：往上带几条上下文，命中行才能落在视口偏上的舒适位置。
        olderRestoreRef.current = null
        const last = messagesRef.current.length - 1
        setWindowStart(Math.max(0, index - SEARCH_CONTEXT_BEFORE))
        // 命中靠近末尾时窗口已经包含最新消息，回到普通“跟随最新”模式。
        setWindowEnd(
          index + SEARCH_CONTEXT_AFTER >= last ? null : Math.min(last, index + SEARCH_CONTEXT_AFTER)
        )
      }
      stickyRef.current = false
      updateAtBottom(false)
      setNavigationVersion((value) => value + 1)
      // 窗口切换后的最终布局可能晚一帧甚至更久；再做两次静默校准。
      for (const delay of [80, 240]) {
        navigationTimersRef.current.push(
          window.setTimeout(() => {
            if (navigationTokenRef.current === token && pinpoint(target, false)) {
              navigationRef.current = null
            }
          }, delay)
        )
      }
    },
    [pinpoint, updateAtBottom]
  )
  useLayoutEffect(() => {
    const target = navigationRef.current
    if (!target) {
      return
    }
    if (deferInitialScrollRef.current) {
      deferInitialScrollRef.current = false
      return
    }
    let attempts = 4
    const run = () => {
      if (pinpoint(target, true)) {
        navigationRef.current = null
        return
      }
      if (attempts > 0) {
        attempts -= 1
        requestAnimationFrame(run)
      }
    }
    run()
  }, [navigationVersion, pinpoint, renderEnd, start])

  const cancelNavigation = useCallback(() => {
    navigationTokenRef.current += 1
    navigationRef.current = null
    navigatingRef.current = false
    for (const timer of navigationTimersRef.current) {
      window.clearTimeout(timer)
    }
    navigationTimersRef.current = []
  }, [])
  useEffect(() => {
    registerMessageSearchNavigate(navigateSearch, cancelNavigation)
    return () => {
      registerMessageSearchNavigate(null)
      window.clearTimeout(navigationClearTimer.current)
      for (const timer of navigationTimersRef.current) {
        window.clearTimeout(timer)
      }
    }
  }, [cancelNavigation, navigateSearch])

  /** 停止滚动后把窗口收缩到视口附近；上方被移除时用保留的首条消息做锚点。 */
  const trimWindowRef = useRef<() => void>(() => {})
  const trimWindow = useCallback(() => {
    trimTimerRef.current = 0
    if (
      windowEndRef.current !== null ||
      navigatingRef.current ||
      restoreScrollRef.current ||
      pendingVersionSwitchRef.current ||
      stickyRef.current
    ) {
      return
    }
    // 刚补载较新消息时先不收缩，但这段时间过去后要继续收缩，别把扩大的窗口一直留着。
    if (Date.now() < suppressTrimUntilRef.current) {
      trimTimerRef.current = window.setTimeout(
        () => trimWindowRef.current(),
        Math.max(TRIM_AFTER_SCROLL_MS, suppressTrimUntilRef.current - Date.now() + 80)
      )
      return
    }
    // 上翻加载的补偿还没完成，稍后再试，避免两个 scrollTop 校正互相打架。
    if (loadingOlderRef.current) {
      trimTimerRef.current = window.setTimeout(() => trimWindowRef.current(), TRIM_AFTER_SCROLL_MS)
      return
    }
    const scroll = scrollRef.current
    const all = messagesRef.current
    if (!scroll || all.length <= INITIAL_WINDOW + KEEP_ABOVE) {
      return
    }
    const rootRect = scroll.getBoundingClientRect()
    // 只从视口上下边缘向内取样，避免为了找首尾消息测量成百上千个 DOM 节点。
    const messageAt = (startY: number, direction: 1 | -1) => {
      for (let step = 0; step < 16; step += 1) {
        const element = document.elementFromPoint(
          rootRect.left + rootRect.width / 2,
          startY + direction * step * 10
        )
        const message = element?.closest<HTMLElement>('[data-message-id]')
        if (message) {
          return message
        }
      }
      return null
    }
    const first = messageAt(rootRect.top + 2, 1)
    const last = messageAt(rootRect.bottom - 2, -1)
    if (!first || !last) {
      return
    }
    const firstIndex = all.findIndex((message) => message.id === first.dataset.messageId)
    const lastIndex = all.findIndex((message) => message.id === last.dataset.messageId)
    if (firstIndex < 0 || lastIndex < 0) {
      return
    }
    const newStart = Math.max(0, firstIndex - KEEP_ABOVE)
    const newTailValue = lastIndex + KEEP_BELOW
    const newTail = newTailValue >= all.length - 1 ? null : newTailValue
    const currentEnd = renderEndRef.current
    const startTrimmed = newStart > startRef.current
    const tailTrimmed =
      newTail !== null &&
      newTail < currentEnd &&
      (tailEndRef.current === null || newTail < tailEndRef.current)
    if (!startTrimmed && !tailTrimmed) {
      return
    }
    if (startTrimmed) {
      const keep = all[newStart]
      const node = scroll.querySelector<HTMLElement>(`[data-message-id="${CSS.escape(keep.id)}"]`)
      if (!node) {
        return
      }
      trimAnchorRef.current = { messageId: keep.id, top: node.getBoundingClientRect().top }
      suppressOlderUntilRef.current = Date.now() + 140
      setWindowStart(newStart)
    }
    if (tailTrimmed) {
      setTailEnd(newTail)
    }
  }, [])
  trimWindowRef.current = trimWindow

  useLayoutEffect(() => {
    const anchor = trimAnchorRef.current
    if (!anchor) {
      return
    }
    const scroll = scrollRef.current
    const node = scroll?.querySelector<HTMLElement>(
      `[data-message-id="${CSS.escape(anchor.messageId)}"]`
    )
    if (scroll && node) {
      scroll.scrollTop += node.getBoundingClientRect().top - anchor.top
      scrollTopRef.current = scroll.scrollTop
      autoScrollRef.current = { top: scroll.scrollTop, at: Date.now() }
    }
    trimAnchorRef.current = null
  }, [renderEnd, start])

  // 内容、键盘和输入框高度变化时，继续遵循当前跟随状态。
  const lastClientHeightRef = useRef(0)
  useLayoutEffect(() => {
    const content = contentRef.current
    const scroll = scrollRef.current
    if (!content || !scroll) {
      return
    }
    const observer = new ResizeObserver(() => {
      const clientHeight = scroll.clientHeight
      const viewportChanged =
        lastClientHeightRef.current !== 0 && lastClientHeightRef.current !== clientHeight
      lastClientHeightRef.current = clientHeight
      metricsRef.current = { height: scroll.scrollHeight, client: clientHeight }
      // 分支切换后内容尺寸仍在收尾（图片/代码/字体）时，按锚点重新校准。
      if (restoreScrollRef.current) {
        applyVersionAnchor()
        return
      }
      // 键盘动画期间滚动层每帧都在变矮：直接贴底，和输入框一起平滑上移。
      // 流式内容的增高不走这里，仍交给下面的小步跟随，避免正文一跳一跳。
      if (viewportChanged && stickyRef.current) {
        jumpToBottom()
        return
      }
      scrollToBottom()
    })
    observer.observe(content)
    observer.observe(scroll)
    return () => observer.disconnect()
  }, [applyVersionAnchor, isMobile, jumpToBottom, scrollToBottom])

  /**
   * 逐条消息的高度锚定：屏外消息被图片/字体/代码块晚一步撑高时，
   * 如果它完整位于视口上方，就把高度差加回 scrollTop，视口里的文字原地不动。
   */
  useLayoutEffect(() => {
    const observer = new ResizeObserver((entries) => {
      const scroll = scrollRef.current
      if (!scroll) {
        return
      }
      const width = scroll.clientWidth
      if (messageWidthRef.current !== 0 && messageWidthRef.current !== width) {
        // 宽度变化会让所有消息重新换行，全部高度基线作废，等布局稳定后重新测。
        messageWidthRef.current = width
        messageHeightsRef.current = new WeakMap()
        return
      }
      messageWidthRef.current = width
      const rootTop = scroll.getBoundingClientRect().top
      let shift = 0
      for (const entry of entries) {
        const element = entry.target as HTMLElement
        if (!element.isConnected || !scroll.contains(element)) {
          continue
        }
        const id = element.dataset.messageId
        if (!id) {
          continue
        }
        const rect = element.getBoundingClientRect()
        const height = rect.height
        const previous = messageHeightsRef.current.get(element)
        messageHeightsRef.current.set(element, { id, height })
        if (!previous || previous.id !== id || height <= 0 || Math.abs(height - previous.height) < 0.5) {
          continue
        }
        if (rect.bottom <= rootTop + 0.5) {
          shift += height - previous.height
        }
      }
      if (Math.abs(shift) < 0.5 || stickyRef.current) {
        return
      }
      if (
        restoreScrollRef.current ||
        pendingVersionSwitchRef.current ||
        navigatingRef.current ||
        windowEndRef.current !== null ||
        trimAnchorRef.current ||
        olderRestoreRef.current
      ) {
        return
      }
      scroll.scrollTop += shift
      scrollTopRef.current = scroll.scrollTop
      autoScrollRef.current = { top: scroll.scrollTop, at: Date.now() }
    })
    messageObserverRef.current = observer
    observedMessagesRef.current = new Set()
    messageHeightsRef.current = new WeakMap()
    messageWidthRef.current = 0
    return () => {
      observer.disconnect()
      messageObserverRef.current = null
      observedMessagesRef.current = new Set()
    }
  }, [isMobile, session.id])

  useLayoutEffect(() => {
    const observer = messageObserverRef.current
    const content = contentRef.current
    if (!observer || !content) {
      return
    }
    const current = new Set<HTMLElement>()
    for (const element of content.querySelectorAll<HTMLElement>('[data-message-id]')) {
      current.add(element)
      if (observedMessagesRef.current.has(element)) {
        continue
      }
      observedMessagesRef.current.add(element)
      observer.observe(element)
    }
    for (const element of observedMessagesRef.current) {
      if (!current.has(element)) {
        observedMessagesRef.current.delete(element)
        observer.unobserve(element)
      }
    }
  })

  const scrollSessionRef = useRef('')
  useLayoutEffect(
    () => () => {
      cancelAnimationFrame(followFrame.current)
      cancelAnimationFrame(versionAnchorFrameRef.current)
      window.clearTimeout(compactTimerRef.current)
      window.clearTimeout(trimTimerRef.current)
    },
    [session.id]
  )

  useLayoutEffect(() => {
    applyVersionAnchor()
  }, [applyVersionAnchor, branchPad, renderEnd, start, versionSwitchToken])

  const previousLastIdRef = useRef(lastMessageId)
  useLayoutEffect(() => {
    const lastChanged = previousLastIdRef.current !== lastMessageId
    previousLastIdRef.current = lastMessageId
    // 分支切换自己会处理滚动；不要把它当成“出现新消息”从而贴底。
    if (pendingVersionSwitchRef.current) {
      return
    }
    if (lastChanged) {
      restoreScrollRef.current = null
      window.clearTimeout(trimTimerRef.current)
      trimTimerRef.current = 0
      setTailEnd(null)
      if (branchPadRef.current > 0) {
        branchPadRef.current = 0
        setBranchPad(0)
      }
    }
    // 搜索聚焦历史时又产生了新消息（发送/重生成/切分支）：退出聚焦并关闭搜索，
    // 否则搜索会自动重新定位回旧命中，把刚发送的消息再次挡住。
    if (lastChanged && windowEndRef.current !== null) {
      closeMessageSearch()
      suppressOlderUntilRef.current = Date.now() + 120
      resetWindowRef.current = true
      setWindowEnd(null)
      setWindowStart(Math.max(0, messagesRef.current.length - INITIAL_WINDOW))
      return
    }
    const scroll = scrollRef.current
    const sessionChanged = scrollSessionRef.current !== session.id
    scrollSessionRef.current = session.id
    stickyRef.current = true
    updateAtBottom(true)
    // 初次进入或新增消息后离底部很远时直接贴底；其余情况缓动跟随。
    const far =
      scroll !== null &&
      scroll.scrollHeight - scroll.scrollTop - scroll.clientHeight > scroll.clientHeight
    if (sessionChanged || far) {
      jumpToBottom()
    } else {
      scrollToBottom()
    }
  }, [lastMessageId, jumpToBottom, scrollToBottom, session.id, updateAtBottom])

  useEffect(closeSearchPanel, [session.id, lastMessageId])

  const selectVersion = useCallback(
    (messageId: string, anchorTop: number) => {
      if (streaming) {
        return
      }
      restoreScrollRef.current = { messageId, top: anchorTop }
      pendingVersionSwitchRef.current = true
      versionAnchorAttemptsRef.current = 0
      cancelAnimationFrame(versionAnchorFrameRef.current)
      window.clearTimeout(compactTimerRef.current)
      compactTimerRef.current = 0
      window.clearTimeout(trimTimerRef.current)
      trimTimerRef.current = 0
      branchPadRef.current = 0
      setBranchPad(0)
      setVersionSwitchToken((value) => value + 1)
      stickyRef.current = false
      updateAtBottom(false)
      closeSearchPanel()
      selectMessageVersion(session.id, messageId)
    },
    [session.id, streaming, updateAtBottom]
  )

  // 跨移动端断点时切换滚动层，并保持输入框及当前阅读位置。
  useLayoutEffect(() => {
    const el = scrollRef.current
    if (!el) {
      return
    }
    if (stickyRef.current) {
      scrollToBottom()
    } else {
      el.scrollTop = scrollTopRef.current
    }
    const processScroll = () => {
      // 自己的贴底/缓动写入会每帧触发一次 scroll；只有仍停在写入位置时才跳过。
      // 用户紧接着向任一方向继续滚动，差值会立刻超过 2px，必须照常处理。
      const auto = autoScrollRef.current
      if (Date.now() - auto.at < 200 && Math.abs(el.scrollTop - auto.top) <= 2) {
        scrollTopRef.current = el.scrollTop
        return
      }
      // 用户已经自己滚动，分支锚点不再继续追内容尺寸。
      if (
        restoreScrollRef.current &&
        !pendingVersionSwitchRef.current &&
        (Date.now() - auto.at > 200 || Math.abs(el.scrollTop - auto.top) > 2)
      ) {
        restoreScrollRef.current = null
      }
      // 搜索聚焦的只是一段历史；滚到这段的底部也不等于回到会话最新。
      if (windowEndRef.current !== null && renderEndRef.current < messagesRef.current.length - 1) {
        updateAtBottom(false)
        scrollTopRef.current = el.scrollTop
        return
      }
      const metrics = metricsRef.current
      const height = metrics.height || el.scrollHeight
      const client = metrics.client || el.clientHeight
      const nearBottom = height - el.scrollTop - client < STICKY_THRESHOLD
      const movingUp = el.scrollTop < scrollTopRef.current - 1
      const tailLimited =
        windowEndRef.current === null &&
        tailEndRef.current !== null &&
        renderEndRef.current < messagesRef.current.length - 1
      if (tailLimited) {
        // 渲染窗口右端还不是会话最新：在接近窗口底部前就补载较新消息，
        // 避免惯性滚动先撞到临时边界停住、等 React 提交后才继续。
        updateAtBottom(false)
        stickyRef.current = false
        if (compactTimerRef.current) {
          window.clearTimeout(compactTimerRef.current)
          compactTimerRef.current = 0
        }
        const remainingToWindowEnd = height - el.scrollTop - client
        // 只有向下靠近窗口右端时才补较新消息；向上翻时不要白挂载尾部。
        if (
          !movingUp &&
          remainingToWindowEnd < Math.max(NEWER_PREFETCH_MIN, client * NEWER_PREFETCH_FACTOR)
        ) {
          loadNewer()
        }
      } else if (nearBottom) {
        stickyRef.current = true
        updateAtBottom(true)
        // 停稳在底部后收缩窗口；稍等 80ms，避免到达底部的同一帧立刻卸载大量历史。
        const target = Math.max(0, messagesRef.current.length - INITIAL_WINDOW)
        if (startRef.current < target && windowEndRef.current === null) {
          if (!compactTimerRef.current) {
            compactTimerRef.current = window.setTimeout(compactToTail, COMPACT_AFTER_BOTTOM_MS)
          }
        }
      } else {
        if (compactTimerRef.current) {
          window.clearTimeout(compactTimerRef.current)
          compactTimerRef.current = 0
        }
        if (el.scrollTop < scrollTopRef.current) {
          stickyRef.current = false
          updateAtBottom(false)
        }
      }
      // 用户已经向上离开分支末尾的空白区，可以收掉临时补的高度；此时 scrollTop 不受影响。
      if (branchPadRef.current > 0 && el.scrollTop < height - client - branchPadRef.current - 1) {
        branchPadRef.current = 0
        setBranchPad(0)
      }
      // 滚到顶部附近时展开上一批历史消息；补偿逻辑在页面顶部继续滚动时保持位置。
      // 只在上翻时加载，向下翻离顶部近也先把已经挂载的窗口继续往下走完。
      if (movingUp && el.scrollTop < LOAD_OLDER_THRESHOLD) {
        loadOlder()
      }
      // 停止滚动后把视口上下多余的消息卸载；期间用户继续滚动会重置这个计时。
      window.clearTimeout(trimTimerRef.current)
      trimTimerRef.current = window.setTimeout(trimWindow, TRIM_AFTER_SCROLL_MS)
      scrollTopRef.current = el.scrollTop
    }
    el.addEventListener('scroll', processScroll, { passive: true })
    return () => el.removeEventListener('scroll', processScroll)
  }, [compactToTail, isMobile, loadNewer, loadOlder, scrollToBottom, trimWindow, updateAtBottom])

  /**
   * 触底/触顶后的橡皮筋回弹：滚动已经到边界时继续拖动，内容层跟手位移，
   * 松手用带一点回弹的曲线收回。只作用于消息内容列，输入框保持不动。
   */
  useEffect(() => {
    if (!isMobile) {
      return
    }
    const scroll = scrollRef.current
    const content = contentRef.current
    if (!scroll || !content) {
      return
    }
    const MAX_PULL = 72
    const DAMP = 0.38
    let start: { x: number; y: number; edge: 'top' | 'bottom' } | null = null
    let offset = 0
    let settleTimer = 0
    const clearSettle = () => {
      window.clearTimeout(settleTimer)
      settleTimer = 0
    }
    const snapBack = (animate: boolean) => {
      clearSettle()
      if (!offset) {
        content.style.transition = ''
        content.style.transform = ''
        content.style.willChange = ''
        return
      }
      offset = 0
      if (animate) {
        content.style.transition = 'transform 320ms cubic-bezier(0.22, 1.2, 0.36, 1)'
        content.style.transform = 'translate3d(0, 0, 0)'
        settleTimer = window.setTimeout(() => {
          settleTimer = 0
          content.style.transition = ''
          content.style.transform = ''
          content.style.willChange = ''
        }, 340)
      } else {
        content.style.transition = ''
        content.style.transform = ''
        content.style.willChange = ''
      }
    }
    const onTouchStart = (event: TouchEvent) => {
      start = null
      if (event.touches.length !== 1) {
        return
      }
      // 上一次回弹还没结束时再次触摸，先立刻归位，避免从半空开始。
      snapBack(false)
      const touch = event.touches[0]
      const max = scroll.scrollHeight - scroll.clientHeight
      if (scroll.scrollTop <= 0) {
        start = { x: touch.clientX, y: touch.clientY, edge: 'top' }
      } else if (max >= 0 && scroll.scrollTop >= max - 1) {
        start = { x: touch.clientX, y: touch.clientY, edge: 'bottom' }
      }
    }
    const onTouchMove = (event: TouchEvent) => {
      if (!start || event.touches.length !== 1) {
        return
      }
      const touch = event.touches[0]
      const dx = touch.clientX - start.x
      const dy = touch.clientY - start.y
      // 横向侧滑交给抽屉手势，纵向到边才回弹。
      if (Math.abs(dx) > Math.abs(dy) + 8) {
        start = null
        return
      }
      const overshoot = start.edge === 'top' ? dy : -dy
      if (overshoot <= 0) {
        if (offset) {
          snapBack(false)
        }
        return
      }
      event.preventDefault()
      offset = Math.min(MAX_PULL, overshoot * DAMP)
      content.style.willChange = 'transform'
      content.style.transition = 'none'
      content.style.transform = `translate3d(0, ${start.edge === 'top' ? offset : -offset}px, 0)`
    }
    const onTouchEnd = () => {
      start = null
      snapBack(true)
    }
    scroll.addEventListener('touchstart', onTouchStart, { passive: true })
    scroll.addEventListener('touchmove', onTouchMove, { passive: false })
    scroll.addEventListener('touchend', onTouchEnd, { passive: true })
    scroll.addEventListener('touchcancel', onTouchEnd, { passive: true })
    return () => {
      scroll.removeEventListener('touchstart', onTouchStart)
      scroll.removeEventListener('touchmove', onTouchMove)
      scroll.removeEventListener('touchend', onTouchEnd)
      scroll.removeEventListener('touchcancel', onTouchEnd)
      clearSettle()
      snapBack(false)
    }
  }, [isMobile])

  const lastIndex = messages.length - 1
  // 聚焦窗口只渲染到 renderEnd；最后一条单独渲染的优化只适用于真正的最新消息。
  const lastMessage = tailRendered ? messages[renderEnd] : undefined
  const uploadRetryId = getUploadRetryId(messages, streaming)
  const compaction = session.compaction
  const cutoffIndex = compactionCutoffIndex(messages, compaction)
  return (
    <ScrollToBottomContext.Provider value={{ scrollToBottom, forceScrollToBottom, atBottom }}>
      <div ref={isMobile ? undefined : scrollRef} className={styles.container}>
        <div ref={isMobile ? scrollRef : undefined} className={styles.scroll}>
          <div ref={contentRef} className={styles.column}>
            <HistoryRows
              sessionId={session.id}
              messages={history}
              startIndex={start}
              lastIndex={lastIndex}
              retryUploadId={uploadRetryId}
              versions={versions}
              cutoffIndex={cutoffIndex}
              compaction={compaction}
              onSelectVersion={selectVersion}
              onStopFollowing={stopFollowing}
            />
            {lastMessage ? (
              <Fragment key={lastMessage.id}>
                {lastMessage.role === 'user' ? (
                  <UserMessage
                    sessionId={session.id}
                    message={lastMessage}
                    retryUploadId={uploadRetryId}
                    isFirst={lastIndex === 0}
                    isLast
                    busy={streaming}
                    versions={versions.get(lastMessage.id) ?? EMPTY_VERSIONS}
                    onSelectVersion={selectVersion}
                    onStopFollowing={stopFollowing}
                  />
                ) : (
                  <AssistantMessage
                    sessionId={session.id}
                    message={lastMessage}
                    isLast
                    streaming={streaming}
                    busy={streaming}
                    versions={versions.get(lastMessage.id) ?? EMPTY_VERSIONS}
                    onSelectVersion={selectVersion}
                  />
                )}
                {cutoffIndex === lastIndex && compaction ? (
                  <CompactionDivider
                    sessionId={session.id}
                    compaction={compaction}
                    count={lastIndex + 1}
                  />
                ) : null}
              </Fragment>
            ) : null}
            {branchPad > 0 ? (
              <div className={styles.branchPad} style={{ height: branchPad }} aria-hidden />
            ) : null}
          </div>
        </div>
        {footer}
      </div>
    </ScrollToBottomContext.Provider>
  )
}
