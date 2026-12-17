import { useEffect, useRef, useState } from 'react'
import { useTranslate } from '../../i18n/index.js'
import { getVisibleMessages } from '../../services/chat/branches.js'
import { getReplyText } from '../../services/chat/reply.js'
import type { Message, Session } from '../../services/chat/types.js'
import { IconCloseOutline16, IconSearchOutline16 } from '../base/icons.js'
import { IconButton } from '../base/IconButton.js'
import {
  closeMessageSearch,
  setMessageSearchActive,
  setMessageSearchQuery,
  useMessageSearch,
} from './messageSearchState.js'
import { clearMessageSearchHighlight } from './messageSearchHighlight.js'
import {
  cancelMessageSearchNavigation,
  navigateMessageSearch,
} from './messageSearchNavigate.js'
import styles from './MessageSearch.module.css'

const MAX_MATCHES = 200
const SNIPPET_RADIUS = 36
/** 停止输入后再扫描：长会话里每次按键都全量查找会阻塞输入。 */
const SEARCH_DEBOUNCE_MS = 120

type SearchMatch = {
  messageId: string
  role: Message['role']
  /** 查询词在该消息中的第几次出现 */
  occurrence: number
  before: string
  hit: string
  after: string
}

type CachedText = { text: string; lower: string }

/** 消息对象不可变；缓存原文和 lowerCase，避免每次搜索都重新拼接近万字正文。 */
const textCache = new WeakMap<Message, CachedText>()

const searchableText = (message: Message): CachedText => {
  const cached = textCache.get(message)
  if (cached) {
    return cached
  }
  const text = message.role === 'user' ? message.content : getReplyText(message)
  const value = { text, lower: text.toLowerCase() }
  textCache.set(message, value)
  return value
}

const normalize = (value: string) => value.replace(/\s+/g, ' ')

const makeSnippet = (text: string, index: number, length: number) => {
  const start = Math.max(0, index - SNIPPET_RADIUS)
  const end = Math.min(text.length, index + length + SNIPPET_RADIUS)
  return {
    before: (start > 0 ? '…' : '') + normalize(text.slice(start, index)),
    hit: normalize(text.slice(index, index + length)),
    after: normalize(text.slice(index + length, end)) + (end < text.length ? '…' : ''),
  }
}

const findMatches = (messages: Message[], query: string): SearchMatch[] => {
  const trimmed = query.trim()
  if (!trimmed) {
    return []
  }
  const needle = trimmed.toLowerCase()
  const matches: SearchMatch[] = []
  // 从最新消息往回找：多数搜索针对近期内容，第一条命中就在已渲染的末尾窗口里，
  // 不必为了定位一条很早的消息把整段长历史重新挂载。
  for (let messageIndex = messages.length - 1; messageIndex >= 0; messageIndex -= 1) {
    const message = messages[messageIndex]
    const { text, lower: haystack } = searchableText(message)
    if (!text) {
      continue
    }
    let index = haystack.indexOf(needle)
    let occurrence = 0
    while (index !== -1 && matches.length < MAX_MATCHES) {
      matches.push({
        messageId: message.id,
        role: message.role,
        occurrence,
        ...makeSnippet(text, index, trimmed.length),
      })
      occurrence += 1
      index = haystack.indexOf(needle, index + needle.length)
    }
    if (matches.length >= MAX_MATCHES) {
      break
    }
  }
  return matches
}

const EMPTY_MATCHES: SearchMatch[] = []

/** 会话内关键词搜索：只搜当前分支的用户输入与 AI 正文 */
export const MessageSearch = ({
  session,
  streaming,
}: {
  session: Session
  streaming: boolean
}) => {
  const t = useTranslate()
  const open = useMessageSearch((state) => state.open)
  const sessionId = useMessageSearch((state) => state.sessionId)
  const query = useMessageSearch((state) => state.query)
  const activeIndex = useMessageSearch((state) => state.activeIndex)
  const messages = getVisibleMessages(session)
  const messagesRef = useRef(messages)
  messagesRef.current = messages
  // 只有流式结束、消息数量或当前分支变化时才重新扫描；正文每帧增长不会触发。
  const visibleVersion = `${session.id}:${messages.length}:${messages.at(-1)?.id ?? ''}:${
    session.compaction?.beforeMessageId ?? ''
  }:${streaming}`
  const [found, setFound] = useState<{ query: string; matches: SearchMatch[] }>({
    query: '',
    matches: EMPTY_MATCHES,
  })
  /** 结果列表只用于挑选命中；点选/上下跳转后收起，避免遮住刚定位到的正文。 */
  const [showResults, setShowResults] = useState(true)
  const matches = found.query === query ? found.matches : EMPTY_MATCHES
  const active = matches.length > 0 ? Math.min(activeIndex, matches.length - 1) : 0

  useEffect(() => {
    setShowResults(true)
  }, [query])

  useEffect(() => {
    if (!open || sessionId !== session.id || !query.trim()) {
      setFound({ query: '', matches: EMPTY_MATCHES })
      return
    }
    const timer = window.setTimeout(() => {
      setFound({ query, matches: findMatches(messagesRef.current, query) })
    }, SEARCH_DEBOUNCE_MS)
    return () => window.clearTimeout(timer)
  }, [open, query, session.id, sessionId, visibleVersion])

  // 查询词或当前命中变化时交给 MessageList 定位：它会展开消息窗口、停止贴底并滚到命中行。
  useEffect(() => {
    if (!open || !query.trim() || matches.length === 0) {
      cancelMessageSearchNavigation()
      clearMessageSearchHighlight()
      return
    }
    const match = matches[active]
    const timer = window.setTimeout(() => {
      navigateMessageSearch({
        messageId: match.messageId,
        occurrence: match.occurrence,
        query,
      })
    }, 0)
    return () => window.clearTimeout(timer)
  }, [active, matches, open, query])

  useEffect(() => () => clearMessageSearchHighlight(), [])

  const jumpTo = (index: number) => {
    setMessageSearchActive(index)
    setShowResults(false)
  }

  const move = (delta: number) => {
    if (matches.length === 0) {
      return
    }
    jumpTo((active + delta + matches.length) % matches.length)
  }

  if (!open || sessionId !== session.id) {
    return null
  }

  return (
    <div className={styles.root}>
      <div className={styles.bar}>
        <IconSearchOutline16 />
        <input
          className={styles.input}
          value={query}
          autoFocus
          enterKeyHint="search"
          placeholder={t('messageSearchPlaceholder')}
          onFocus={() => setShowResults(true)}
          onChange={(event) => setMessageSearchQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault()
              move(event.shiftKey ? -1 : 1)
            } else if (event.key === 'Escape') {
              event.preventDefault()
              closeMessageSearch()
            }
          }}
        />
        <span className={styles.count}>
          {matches.length > 0 ? `${active + 1}/${matches.length}` : '0/0'}
        </span>
        <button
          type="button"
          className={styles.nav}
          aria-label={t('messageSearchPrev')}
          disabled={matches.length === 0}
          onClick={() => move(-1)}
        >
          ↑
        </button>
        <button
          type="button"
          className={styles.nav}
          aria-label={t('messageSearchNext')}
          disabled={matches.length === 0}
          onClick={() => move(1)}
        >
          ↓
        </button>
        <IconButton
          size="m"
          icon={<IconCloseOutline16 />}
          aria-label={t('close')}
          onClick={closeMessageSearch}
        />
      </div>
      {showResults && query.trim() ? (
        <div className={styles.results}>
          {matches.length > 0 ? (
            matches.map((match, index) => (
              <button
                key={`${match.messageId}-${match.occurrence}`}
                type="button"
                className={
                  index === active ? `${styles.result} ${styles.resultActive}` : styles.result
                }
                onClick={() => jumpTo(index)}
              >
                <span className={styles.role}>
                  {match.role === 'user'
                    ? t('messageSearchUser')
                    : t('messageSearchAssistant')}
                </span>
                <span className={styles.snippet}>
                  {match.before}
                  <mark className={styles.mark}>{match.hit}</mark>
                  {match.after}
                </span>
              </button>
            ))
          ) : (
            <div className={styles.empty}>{t('messageSearchNoResults')}</div>
          )}
        </div>
      ) : null}
    </div>
  )
}
