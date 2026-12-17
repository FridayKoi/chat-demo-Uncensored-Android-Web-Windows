import clsx from 'clsx'
import { memo, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  IconChevronDownOutline14,
  IconGlobeLanguageOutline14,
  IconPlusOutline20,
  IconPromptOutline16,
  IconSendOutline16,
  IconStopFill16,
  IconThinkOutline14,
} from '../base/icons.js'
import {
  defaultModelFor,
  findDeepSeekProvider,
  isOpenAIProtocol,
  setSearch,
  setThinking,
  THINKING_EFFORTS,
  useSettings,
} from '../../services/settings.js'
import { useIsMobile } from '../../app/viewport.js'
import {
  sendMessage,
  setSessionThinkingEffort,
  stopReply,
  useChatStore,
} from '../../services/chat/store.js'
import {
  addDraftFiles,
  EMPTY_DRAFT,
  getDraft,
  prepareDraftMessage,
  removeDraftAttachment,
  retryDraftAttachment,
  setDraftText,
  setDraftThinkingEffort,
  useDrafts,
} from '../../services/chat/drafts.js'
import { stopReadAloud } from '../../services/speech/readAloud.js'
import { useScrollState } from '../messages/scrollContext.js'
import { IconButton } from '../base/IconButton.js'
import { Tooltip } from '../base/Tooltip.js'
import { Switch } from '../base/Switch.js'
import { effortTextColorAt, EffortSlider } from './EffortSlider.js'
import { useAnchoredPosition, useDismiss } from '../base/anchored.js'
import { ensureProviderApiKey } from '../settings/settingsDialogState.js'
import { AttachmentPicker } from './AttachmentPicker.js'
import { DragMask, useFileDrop } from './DragMask.js'
import { showToast } from '../base/toastState.js'
import { haptic, hapticLevel } from '../../services/haptics.js'
import {
  ACCEPT,
  OPENAI_ACCEPT,
  isOpenAIAttachmentSupported,
  markAttachmentLocal,
  useUploads,
} from '../../services/attachments.js'
import { DraftAttachments } from './DraftAttachments.js'
import { openModelPicker } from './modelPickerState.js'
import { openNewChatPrompt } from '../session/sessionPromptState.js'
import { useTranslate } from '../../i18n/index.js'
import styles from './ChatInput.module.css'

/** 输入框：自适应高度的文本框 + 文件 + 深度思考与智能搜索开关 + 语音输入 + 发送 / 停止 */
export const ChatInput = memo(function ChatInput({ sessionId }: { sessionId: string | null }) {
  // 切换目标时释放录音、转写和 DOM 状态；文字与附件由草稿服务保留。
  return <Input key={sessionId === null ? 'new' : `session:${sessionId}`} sessionId={sessionId} />
})

const Input = ({ sessionId }: { sessionId: string | null }) => {
  const t = useTranslate()
  const { forceScrollToBottom, atBottom } = useScrollState()
  const draft = useDrafts((state) => state.drafts.get(sessionId) ?? EMPTY_DRAFT)
  const { text, attachments } = draft
  const setText = (value: string) => setDraftText(sessionId, value)
  const streaming = useChatStore(
    (state) => sessionId !== null && Object.hasOwn(state.streaming, sessionId)
  )
  const thinking = useSettings((state) => state.thinking)
  const globalThinkingEffort = useSettings((state) => state.thinkingEffort)
  const sessionProviderId = useChatStore((state) =>
    sessionId ? state.sessionCache[sessionId]?.providerId : undefined
  )
  const sessionThinkingEffort = useChatStore((state) =>
    sessionId ? state.sessionCache[sessionId]?.thinkingEffort : undefined
  )
  const [popoverOpen, setPopoverOpen] = useState(false)
  const [popoverClosing, setPopoverClosing] = useState(false)
  /** 拖动思考强度时的最近档位预览；松手后回到已提交值 */
  const [effortPreview, setEffortPreview] = useState<number | null>(null)
  const [pickerOpen, setPickerOpen] = useState(false)
  const { anchorRef, floatingRef, position } = useAnchoredPosition<
    HTMLButtonElement,
    HTMLDivElement
  >(popoverOpen, { side: 'top', align: 'start', offset: 8 })
  const closePopover = () => {
    if (popoverClosing) {
      return
    }
    setPopoverClosing(true)
    window.setTimeout(() => {
      setPopoverOpen(false)
      setPopoverClosing(false)
    }, 160)
  }
  const openPopover = () => {
    setPopoverClosing(false)
    setPopoverOpen(true)
  }
  useEffect(() => {
    if (!popoverOpen) {
      setEffortPreview(null)
    }
  }, [popoverOpen])
  useDismiss(popoverOpen, [anchorRef, floatingRef], closePopover, { captureEscape: true })
  const importingHistory = useChatStore((state) => state.importingHistory)
  const isMobile = useIsMobile()
  const search = useSettings((state) => state.search)
  const providers = useSettings((state) => state.providers)
  const activeProviderId = useSettings((state) => state.activeProviderId)
  const prompts = useSettings((state) => state.systemPrompts)
  const activePromptId = useSettings((state) => state.activeSystemPromptId)
  const newChatPromptId = useDrafts((state) =>
    sessionId === null ? (state.drafts.get(null)?.systemPromptId ?? null) : null
  )
  const effectiveProviderId =
    sessionId === null
      ? draft.providerId ?? activeProviderId
      : sessionProviderId ?? activeProviderId
  const activeProvider =
    providers.find((provider) => provider.id === effectiveProviderId) ??
    providers.find((provider) => provider.id === activeProviderId) ??
    providers[0]
  const protocol = activeProvider?.protocol ?? 'anthropic'
  const activeModel = activeProvider?.model.trim() || defaultModelFor(protocol)
  const providerApiKey = activeProvider?.apiKey.trim() ?? ''
  const thinkingEffort =
    (sessionId === null ? draft.thinkingEffort : sessionThinkingEffort) ?? globalThinkingEffort
  const effortLabels = {
    low: t('thinkingEffortLow'),
    high: t('thinkingEffortHigh'),
    max: t('thinkingEffortMax'),
  }
  const effortIndex = Math.max(0, THINKING_EFFORTS.indexOf(thinkingEffort))
  const previewEffort = effortPreview === null ? null : THINKING_EFFORTS[effortPreview]
  const shownEffort = previewEffort ?? thinkingEffort
  const shownEffortIndex = previewEffort ? THINKING_EFFORTS.indexOf(previewEffort) : effortIndex
  const effortColor = effortTextColorAt(
    THINKING_EFFORTS.length > 1 ? shownEffortIndex / (THINKING_EFFORTS.length - 1) : 0
  )
  const commitEffort = (index: number) => {
    const next = THINKING_EFFORTS[index] ?? 'high'
    if (sessionId === null) {
      setDraftThinkingEffort(null, next)
    } else {
      setSessionThinkingEffort(sessionId, next)
    }
  }
  const newChatPrompt = newChatPromptId
    ? prompts.find((prompt) => prompt.id === newChatPromptId)
    : prompts.find((prompt) => prompt.id === activePromptId) ?? prompts[0]
  const newChatPromptName = newChatPrompt?.name ?? t('settingsPromptBuiltin')
  const isOpenAI = isOpenAIProtocol(protocol)
  const draftReady = useUploads(
    (state) => prepareDraftMessage(draft, state.tasks, protocol) !== null
  )
  // DeepSeek 搜索代理和语音接口使用 DeepSeek 官方服务商，与当前聊天模型无关。
  const hasDeepSeekTools = Boolean(findDeepSeekProvider(providers))
  const searchAvailable = !isOpenAI || hasDeepSeekTools
  const fileInputRef = useRef<HTMLInputElement>(null)
  const cameraInputRef = useRef<HTMLInputElement>(null)
  const galleryInputRef = useRef<HTMLInputElement>(null)
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const togglesRef = useRef<HTMLDivElement>(null)

  useLayoutEffect(() => {
    const toggles = togglesRef.current
    if (!toggles) {
      return
    }

    const updateLabels = () => {
      toggles.classList.remove(styles.collapsedToggles)
      toggles.classList.toggle(styles.collapsedToggles, toggles.scrollWidth > toggles.clientWidth)
    }

    updateLabels()
    const observer = new ResizeObserver(updateLabels)
    observer.observe(toggles)
    return () => observer.disconnect()
  }, [t])

  const acceptFiles = (files: File[]) => {
    if (
      files.length === 0 ||
      useChatStore.getState().importingHistory ||
      !ensureProviderApiKey(activeProvider)
    ) {
      return
    }
    const error = addDraftFiles(sessionId, files, providerApiKey, protocol)
    if (error) {
      showToast(error)
    }
  }
  const retryFile = useCallback(
    (id: string) => {
      if (!useChatStore.getState().importingHistory && ensureProviderApiKey(activeProvider)) {
        retryDraftAttachment(sessionId, id, providerApiKey, protocol)
      }
    },
    [activeProvider, protocol, providerApiKey, sessionId]
  )
  const removeFile = useCallback(
    (id: string) => {
      if (!useChatStore.getState().importingHistory) {
        removeDraftAttachment(sessionId, id)
      }
    },
    [sessionId]
  )

  // 协议切换时同步草稿附件状态：
  // - 切到 OpenAI：本地文件直接可用，不经过 Files API；不支持的文档移除并提示。
  // - 切到 Anthropic：本地待发附件开始补传，上传完成后才能发送。
  useEffect(() => {
    const tasks = useUploads.getState().tasks
    if (isOpenAI) {
      for (const attachment of attachments) {
        if (!isOpenAIAttachmentSupported(attachment.file)) {
          removeDraftAttachment(sessionId, attachment.id)
          showToast({ key: 'uploadUnsupportedOpenAIFormat', type: 'error' })
          continue
        }
        const task = tasks[attachment.id]
        if (!task || task.status === 'error' || task.status === 'uploading') {
          markAttachmentLocal(attachment.id)
        }
      }
      return
    }
    for (const attachment of attachments) {
      const task = tasks[attachment.id]
      if ((!task || task.status === 'local') && providerApiKey) {
        retryDraftAttachment(sessionId, attachment.id, providerApiKey, protocol)
      }
    }
  }, [providerApiKey, attachments, isOpenAI, protocol, sessionId])

  const dragging = useFileDrop(acceptFiles)

  // 排队、上传中或上传失败的附件都留在输入框，全部上传成功后才能发送
  const canSend = !importingHistory && !streaming && draftReady

  const send = () => {
    if (
      useChatStore.getState().importingHistory ||
      !prepareDraftMessage(getDraft(sessionId), useUploads.getState().tasks, protocol)
    ) {
      return
    }
    // 文本与上传完成态由提交动作读取最新快照，不使用上一次渲染的草稿。
    if (!ensureProviderApiKey(activeProvider) || !sendMessage(sessionId)) {
      return
    }
    stopReadAloud()
    if (isMobile) {
      textareaRef.current?.blur()
    } else {
      textareaRef.current?.focus()
    }
  }

  return (
    <div className={styles.shell} data-chat-input>
      {atBottom ? null : (
        <Tooltip content={t('scrollToBottom')}>
          <button
            type="button"
            className={styles.scrollToBottom}
            aria-label={t('scrollToBottom')}
            onClick={forceScrollToBottom}
          >
            <IconChevronDownOutline14 />
          </button>
        </Tooltip>
      )}
      <div
        className={clsx(styles.wrapper, sessionId === null ? styles.home : styles.session)}
        onClick={(event) => {
          if (event.target === event.currentTarget) {
            textareaRef.current?.focus({ preventScroll: true })
          }
        }}
      >
        {sessionId === null ? (
          <div className={styles.promptRow}>
            <button
              type="button"
              className={styles.promptChip}
              aria-label={`${t('newChatPromptButton')}: ${newChatPromptName}`}
              onClick={() => {
                haptic()
                openNewChatPrompt()
              }}
            >
              <IconPromptOutline16 />
              <span className={styles.promptChipLabel}>
                {t('newChatPromptButton')} · {newChatPromptName}
              </span>
              <IconChevronDownOutline14 />
            </button>
          </div>
        ) : null}
        {activeProvider && providers.length > 1 ? (
          <div className={styles.modelRow}>
            <button
              type="button"
              className={styles.modelChip}
              aria-label={`${t('modelPickerTitle')}: ${activeProvider.name} · ${activeModel}`}
              onClick={() => {
                haptic()
                openModelPicker(sessionId)
              }}
            >
              <span
                className={clsx(
                  styles.modelDot,
                  isOpenAIProtocol(protocol) && styles.modelDotOpenAI
                )}
              />
              <span className={styles.modelChipLabel}>
                {activeProvider.name} · {activeModel}
              </span>
              <IconChevronDownOutline14 />
            </button>
          </div>
        ) : null}
        <DraftAttachments items={attachments} onRetry={retryFile} onRemove={removeFile} />
        <div className={styles.textareaWrapper}>
        <textarea
          ref={textareaRef}
          className={styles.textarea}
          placeholder={t('chatInputPlaceholderChat')}
          rows={2}
          // 移动端不自动聚焦，避免一打开就弹出键盘
          autoFocus={!isMobile}
          disabled={importingHistory}
          value={text}
          enterKeyHint={isMobile ? 'enter' : 'send'}
          onChange={(event) => setText(event.target.value)}
          onKeyDown={(event) => {
            // 移动端回车交给输入法插入换行；桌面端 Enter 发送，Shift+Enter 换行。
            if (
              !isMobile &&
              event.key === 'Enter' &&
              !event.shiftKey &&
              !event.nativeEvent.isComposing
            ) {
              event.preventDefault()
              send()
            }
          }}
          onPaste={(event) => {
            const files = Array.from(event.clipboardData.files)
            if (files.length > 0) {
              event.preventDefault()
              acceptFiles(files)
            }
          }}
        />
        <div className={styles.mirror} aria-hidden>
          {`${text}\n`}
        </div>
      </div>
      <div className={styles.functionRow}>
        {/* 深度思考 / 智能搜索开关，tooltip 在按钮上方 */}
        <div ref={togglesRef} className={styles.toggles}>
          <Tooltip content={t('deactivatedThinkTooltip')}>
            <button
              ref={anchorRef}
              type="button"
              className={clsx(styles.toggle, thinking && styles.selected)}
              aria-label={t('thinkingSwitch')}
              aria-pressed={thinking}
              aria-haspopup="dialog"
              aria-expanded={popoverOpen}
              onClick={() => {
                haptic()
                if (popoverOpen) {
                  closePopover()
                } else {
                  openPopover()
                }
              }}
            >
              <IconThinkOutline14 />
              <span className={styles.toggleLabel}>{t('thinkingSwitch')}</span>
              <span className={styles.toggleShortLabel}>{t('thinkingSwitchShort')}</span>
            </button>
          </Tooltip>
          <Tooltip
            content={
              searchAvailable ? t('deactivatedSearchTooltip') : t('deepseekToolsUnavailable')
            }
          >
            <button
              type="button"
              className={clsx(styles.toggle, search && searchAvailable && styles.selected)}
              aria-label={t('search')}
              aria-pressed={search && searchAvailable}
              disabled={!searchAvailable}
              onClick={() => {
                haptic()
                setSearch(!search)
              }}
            >
              <IconGlobeLanguageOutline14 />
              <span className={styles.toggleLabel}>{t('search')}</span>
              <span className={styles.toggleShortLabel}>{t('searchShort')}</span>
            </button>
          </Tooltip>
        </div>
        <div className={styles.right}>
          <IconButton
            size="m"
            tone="primary"
            icon={<IconPlusOutline20 />}
            tooltip={t('uploadFile')}
            disabled={importingHistory}
            onClick={() => {
              if (!ensureProviderApiKey(activeProvider)) {
                return
              }
              haptic()
              textareaRef.current?.blur()
              setPickerOpen(true)
            }}
          />
          <input
            ref={cameraInputRef}
            type="file"
            accept="image/*"
            capture="environment"
            hidden
            onChange={(event) => {
              acceptFiles(Array.from(event.target.files ?? []))
              event.target.value = ''
            }}
          />
          <input
            ref={galleryInputRef}
            type="file"
            accept="image/*"
            multiple
            hidden
            onChange={(event) => {
              acceptFiles(Array.from(event.target.files ?? []))
              event.target.value = ''
            }}
          />
          <input
            ref={fileInputRef}
            type="file"
            multiple
            hidden
            accept={isOpenAI ? OPENAI_ACCEPT : ACCEPT}
            onChange={(event) => {
              acceptFiles(Array.from(event.target.files ?? []))
              event.target.value = ''
            }}
          />
          {streaming && sessionId ? (
            <button
              type="button"
              className={styles.sendButton}
              aria-label={t('chatInputStopButtonTooltip')}
              onClick={() => {
                haptic('confirm')
                stopReadAloud()
                stopReply(sessionId)
              }}
            >
              <IconStopFill16 />
            </button>
          ) : (
            <button
              type="button"
              className={clsx(styles.sendButton, !canSend && styles.disabled)}
              aria-label={t('send')}
              aria-disabled={!canSend}
              onClick={() => {
                if (!canSend) {
                  return
                }
                haptic('confirm')
                send()
              }}
            >
              <IconSendOutline16 />
            </button>
          )}
        </div>
      </div>
      {popoverOpen
        ? createPortal(
            <div
              ref={floatingRef}
              className={clsx(
                styles.thinkingPopover,
                popoverClosing && styles.thinkingPopoverClosing
              )}
              style={position ?? undefined}
              role="dialog"
              aria-label={t('thinkingSwitch')}
            >
              <div className={styles.popoverRow}>
                <span className={styles.popoverLabel}>{t('thinkingSwitch')}</span>
                <Switch
                  checked={thinking}
                  onChange={(value) => {
                    haptic()
                    setThinking(value)
                  }}
                  ariaLabel={t('thinkingSwitch')}
                />
              </div>
              <div className={clsx(styles.popoverRow, styles.popoverColumn)}>
                <div className={styles.popoverHeader}>
                  <span className={styles.popoverLabel}>{t('thinkingEffort')}</span>
                  <span className={styles.popoverValue} style={{ color: effortColor }}>
                    {effortLabels[shownEffort]}
                  </span>
                </div>
                <EffortSlider
                  value={effortIndex}
                  max={THINKING_EFFORTS.length - 1}
                  onCommit={commitEffort}
                  onPreview={setEffortPreview}
                  onStep={(index) => hapticLevel(index, THINKING_EFFORTS.length - 1)}
                  disabled={!thinking}
                  ariaLabel={t('thinkingEffort')}
                  valueText={effortLabels[shownEffort]}
                />
              </div>
            </div>,
            document.body
          )
        : null}
        {dragging ? <DragMask /> : null}
        {pickerOpen ? (
          <AttachmentPicker
            onClose={() => setPickerOpen(false)}
            onCamera={() => {
              haptic()
              setPickerOpen(false)
              cameraInputRef.current?.click()
            }}
            onGallery={() => {
              haptic()
              setPickerOpen(false)
              galleryInputRef.current?.click()
            }}
            onFile={() => {
              haptic()
              setPickerOpen(false)
              fileInputRef.current?.click()
            }}
          />
        ) : null}
      </div>
    </div>
  )
}
