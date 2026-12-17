import { useTranslate } from '../../i18n/index.js'
import clsx from 'clsx'
import { memo, useLayoutEffect, useRef, useState } from 'react'
import { useIsMobile } from '../../app/viewport.js'
import { IconChevronDownOutline14, IconEditOutline16 } from '../base/icons.js'
import { getFileViewType, isImage } from '../../services/attachments.js'
import { editMessage, retryUpload } from '../../services/chat/store.js'
import { stopReadAloud } from '../../services/speech/readAloud.js'
import type { UserMessage as UserMessageType } from '../../services/chat/types.js'
import { Button } from '../base/Button.js'
import { IconButton } from '../base/IconButton.js'
import { ensureApiKey } from '../settings/settingsDialogState.js'
import {
  BranchSwitcher,
  type MessageVersions,
  type SelectMessageVersion,
} from './BranchSwitcher.js'
import { MessageFile } from './MessageFile.js'
import { CopyButton } from './CopyButton.js'
import styles from './UserMessage.module.css'

/** 折叠后的最大高度：约 7 行正文（22px 行高）+ 上下 10px 内边距，需与 CSS 的 max-height 一致 */
const COLLAPSED_BUBBLE_HEIGHT = 176

export const UserMessage = memo(function UserMessage({
  sessionId,
  message,
  retryUploadId,
  isFirst,
  isLast,
  busy,
  versions,
  onSelectVersion,
  onStopFollowing,
}: {
  sessionId: string
  message: UserMessageType
  /** 回答因补传附件失败可重试时为该回答 id */
  retryUploadId: string | null
  isFirst: boolean
  isLast: boolean
  busy: boolean
  versions: MessageVersions
  onSelectVersion: SelectMessageVersion
  /** 展开长消息前暂停列表自动贴底，避免内容增高把视图拉走 */
  onStopFollowing: () => void
}) {
  const t = useTranslate()
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(message.content)
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  // 长用户消息默认折叠；是否超过阈值由实际高度测量得出，展开后可用吸底按钮收起
  const [collapsible, setCollapsible] = useState(false)
  const [collapsed, setCollapsed] = useState(false)
  const bubbleRef = useRef<HTMLDivElement>(null)
  const isMobile = useIsMobile()
  const canSend = !busy && (draft.trim() !== '' || message.files.length > 0)
  const singleImage = message.files.length === 1 && isImage(getFileViewType(message.files[0].name))

  useLayoutEffect(() => {
    const textarea = textareaRef.current
    if (editing && textarea) {
      textarea.style.height = 'auto'
      textarea.style.height = `${Math.min(textarea.scrollHeight, 202)}px`
    }
  }, [editing, draft])

  useLayoutEffect(() => {
    if (editing) {
      return
    }
    const bubble = bubbleRef.current
    if (!bubble || !message.content) {
      setCollapsible(false)
      setCollapsed(false)
      return
    }
    // 折叠只是限制 max-height，scrollHeight 仍是完整内容高度。
    // 在 layout effect 里先量再折叠，React 会在绘制前完成状态更新，不会闪出整段长消息。
    const nextCollapsible = bubble.scrollHeight > COLLAPSED_BUBBLE_HEIGHT
    setCollapsible(nextCollapsible)
    setCollapsed(nextCollapsible)
  }, [editing, message.content])

  const sendEdit = () => {
    if (canSend && ensureApiKey() && editMessage(sessionId, message.id, draft.trim())) {
      stopReadAloud()
      setEditing(false)
    }
  }

  return (
    <div className={clsx(styles.container, isFirst && styles.isFirst)} data-message-id={message.id}>
      {message.files.length > 0 ? (
        <div
          className={clsx(
            styles.files,
            message.files.some((file) => !isImage(getFileViewType(file.name))) &&
              styles.filesWithDocuments
          )}
        >
          {message.files.map((file) => (
            <MessageFile
              key={file.id}
              file={file}
              large={singleImage}
              onRetry={retryUploadId ? () => retryUpload(sessionId, retryUploadId) : null}
            />
          ))}
        </div>
      ) : null}
      {editing ? (
        <div className={styles.editor}>
          <textarea
            ref={textareaRef}
            className={styles.textarea}
            aria-label={t('editMessage')}
            autoFocus
            rows={1}
            value={draft}
            disabled={busy}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing) {
                return
              }
              if (event.key === 'Escape') {
                setEditing(false)
              } else if (event.key === 'Enter' && !event.shiftKey && !event.ctrlKey && !isMobile) {
                event.preventDefault()
                sendEdit()
              }
            }}
          />
          <div className={styles.editorActions}>
            <Button size="s" variant="outlined" onClick={() => setEditing(false)}>
              {t('cancel')}
            </Button>
            <Button size="s" disabled={!canSend} onClick={sendEdit}>
              {t('send')}
            </Button>
          </div>
        </div>
      ) : (
        <>
          {message.content ? (
            <div
              ref={bubbleRef}
              className={clsx(styles.bubble, collapsed && styles.bubbleCollapsed)}
            >
              {message.content}
              {collapsible && collapsed ? (
                <>
                  <div className={styles.bubbleFade} aria-hidden="true" />
                  <button
                    type="button"
                    className={clsx(styles.toggleButton, styles.expandButton)}
                    aria-label={t('expandMessage')}
                    onClick={() => {
                      // 先暂停贴底，内容变高时列表保持当前阅读位置
                      onStopFollowing()
                      setCollapsed(false)
                    }}
                  >
                    <IconChevronDownOutline14 />
                  </button>
                </>
              ) : null}
              {collapsible && !collapsed ? (
                <div className={styles.collapseFooter}>
                  <button
                    type="button"
                    className={styles.toggleButton}
                    aria-label={t('collapseMessage')}
                    onClick={() => {
                      onStopFollowing()
                      setCollapsed(true)
                    }}
                  >
                    <span className={styles.flipIcon}>
                      <IconChevronDownOutline14 />
                    </span>
                  </button>
                </div>
              ) : null}
            </div>
          ) : null}
          <div className={styles.bottom}>
            <div className={clsx(styles.actions, isLast && styles.alwaysShow)}>
              {message.content ? <CopyButton text={message.content} /> : null}
              <IconButton
                icon={<IconEditOutline16 />}
                tooltip={t('editMessage')}
                tooltipPlacement="bottom"
                disabled={busy}
                onClick={() => {
                  setDraft(message.content)
                  setEditing(true)
                }}
              />
            </div>
            <BranchSwitcher versions={versions} disabled={busy} onSelect={onSelectVersion} />
          </div>
        </>
      )}
    </div>
  )
})
