import { useTranslate } from '../../i18n/index.js'
import clsx from 'clsx'
import { memo, useState } from 'react'
import {
  IconBranchOutline16,
  IconDataOutline16,
  IconRefreshOutline16,
  IconWarningOutline16,
} from '../base/icons.js'
import { describeReply } from '../../services/chat/describe.js'
import { canContinueReply } from '../../services/chat/reply.js'
import {
  continueReply,
  forkSession,
  regenerateReply,
} from '../../services/chat/store.js'
import { showToast } from '../base/toastState.js'
import { haptic } from '../../services/haptics.js'
import { stopReadAloud } from '../../services/speech/readAloud.js'
import type { AssistantMessage as AssistantMessageType } from '../../services/chat/types.js'
import { openSettings } from '../settings/settingsDialogState.js'
import { IconButton } from '../base/IconButton.js'
import { Button } from '../base/Button.js'
import { Modal } from '../base/Modal.js'
import { Markdown } from '../markdown/Markdown.js'
import { SiteThumbnails } from '../search/SiteLogo.js'
import { toggleSearchPanel, useSearchPanel } from '../search/searchPanelState.js'
import { ReadAloudButton } from './ReadAloudButton.js'
import { CopyButton } from './CopyButton.js'
import { openUsageDialog } from './usageDialogState.js'
import { ReplyArea } from './ReplyArea.js'
import { useReplyView } from './useReplyView.js'
import {
  BranchSwitcher,
  type MessageVersions,
  type SelectMessageVersion,
} from './BranchSwitcher.js'
import styles from './AssistantMessage.module.css'

const TOP_UP_URL = 'https://platform.deepseek.com/top_up'

/** 友好错误下面折叠的原始错误：HTTP 状态、code/type、原始响应体。 */
const ErrorDetails = ({ detail }: { detail: string }) => {
  const t = useTranslate()
  const [open, setOpen] = useState(false)
  return (
    <div className={styles.errorDetail}>
      <button
        type="button"
        className={styles.errorDetailToggle}
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        {open ? t('errorDetailsHide') : t('errorDetailsShow')}
      </button>
      {open ? <pre className={styles.errorDetailBody}>{detail}</pre> : null}
    </div>
  )
}

export const AssistantMessage = memo(function AssistantMessage({
  sessionId,
  message,
  isLast,
  streaming,
  busy,
  versions,
  onSelectVersion,
}: {
  sessionId: string
  message: AssistantMessageType
  isLast: boolean
  streaming: boolean
  busy: boolean
  versions: MessageVersions
  onSelectVersion: SelectMessageVersion
}) {
  const t = useTranslate()
  const [confirmAction, setConfirmAction] = useState<'fork' | 'regenerate' | null>(null)
  const view = useReplyView(message, streaming)
  const panelEntry = useSearchPanel((state) => state.entry)
  const notice = streaming ? null : describeReply(message)
  // 拒答时保留已经下发的思考与正文，结束原因由下方 diagnostic 小框原样展示。
  const answer = view.answer
  const responseText = [answer?.text, notice?.presentation === 'response' ? notice.text : null]
    .filter(Boolean)
    .join('\n\n')
  const copyText = responseText || notice?.text
  const waiting = streaming && view.steps.length === 0 && !view.answer && !message.thinking
  const summaryEntry = `${message.id}-summary`
  const confirmPending = () => {
    const action = confirmAction
    setConfirmAction(null)
    if (!action) {
      return
    }
    stopReadAloud()
    if (action === 'fork') {
      if (forkSession(sessionId, message.id)) {
        showToast({ key: 'forkedChat' })
      }
    } else {
      regenerateReply(sessionId, message.id)
    }
  }
  return (
    <div className={styles.message} data-message-id={message.id}>
      <ReplyArea
        message={message}
        view={view}
        streaming={streaming}
        hasResponse={!!responseText}
      />
      {answer ? (
        <Markdown
          className="ds-assistant-message-main-content"
          content={answer.markdown}
          loading={streaming}
          cacheKey={message.id}
          disableLink={false}
          sources={view.sources}
        />
      ) : null}
      {waiting ? (
        <div className={styles.waiting}>
          {[0, 1, 2].map((index) => (
            <span key={index} className={styles.waitingDot} />
          ))}
        </div>
      ) : null}
      {notice?.presentation === 'diagnostic' ? (
        <div className={styles.diagnostic}>{notice.text}</div>
      ) : notice?.presentation === 'response' ? (
        <Markdown
          className="ds-assistant-message-main-content"
          content={notice.text}
          loading={false}
          cacheKey={`${message.id}-template`}
          disableLink={false}
        />
      ) : notice ? (
        <div className={styles.notice}>
          <IconWarningOutline16 />
          <span>
            {notice.text}
            {notice.action === 'apiKey' ? (
              <>
                {' '}
                <button
                  type="button"
                  className={styles.noticeAction}
                  onClick={() => openSettings('providers')}
                >
                  {t('changeApiKey')}
                </button>
              </>
            ) : null}
            {notice.action === 'topUp' ? (
              <>
                {' '}
                <a
                  className={styles.noticeAction}
                  href={TOP_UP_URL}
                  target="_blank"
                  rel="noreferrer"
                >
                  {t('topUp')}
                </a>
              </>
            ) : null}
          </span>
        </div>
      ) : null}
      {notice?.detail ? <ErrorDetails detail={notice.detail} /> : null}
      {!streaming && view.searchResults.length > 0 ? (
        <div
          className={clsx(styles.summary, panelEntry === summaryEntry && styles.summaryActive)}
          onClick={() => toggleSearchPanel(summaryEntry, view.searchResults)}
        >
          <SiteThumbnails sources={view.searchResults} />
          <span>
            {t(
              view.searchResults.length === 1 ? 'messageSearchSummary' : 'messageSearchSummaries',
              { count: view.searchResults.length }
            )}
          </span>
        </div>
      ) : null}
      {streaming ? null : (
        <div className={styles.bottom}>
          <BranchSwitcher versions={versions} disabled={busy} onSelect={onSelectVersion} />
          <div className={clsx(styles.actions, isLast && styles.alwaysShow)}>
            {copyText ? <CopyButton text={copyText} /> : null}
            {responseText ? (
              <ReadAloudButton messageId={message.id} text={responseText} />
            ) : null}
            <IconButton
              icon={<IconBranchOutline16 />}
              tooltip={t('forkBranch')}
              tooltipPlacement="bottom"
              disabled={busy}
              onClick={() => {
                haptic()
                setConfirmAction('fork')
              }}
            />
            <IconButton
              icon={<IconDataOutline16 />}
              tooltip={t('usageTitle')}
              tooltipPlacement="bottom"
              disabled={busy}
              onClick={() => {
                haptic()
                openUsageDialog(sessionId, message.id)
              }}
            />
            {isLast ? (
              <IconButton
                className={styles.regenerate}
                icon={<IconRefreshOutline16 />}
                tooltip={t('regenerate')}
                tooltipPlacement="bottom"
                disabled={busy}
                onClick={() => {
                  haptic()
                  setConfirmAction('regenerate')
                }}
              />
            ) : null}
          </div>
          {isLast && canContinueReply(message) ? (
            <Button
              variant="outlined"
              size="s"
              className={styles.continueButton}
              disabled={busy}
              onClick={() => {
                stopReadAloud()
                continueReply(sessionId, message.id)
              }}
            >
              {t('continueGenerating')}
            </Button>
          ) : null}
        </div>
      )}
      {confirmAction ? (
        <Modal
          title={t(
            confirmAction === 'fork' ? 'forkConfirmTitle' : 'regenerateConfirmTitle'
          )}
          closable
          onClose={() => setConfirmAction(null)}
          footer={
            <>
              <Button variant="outlined" size="m" onClick={() => setConfirmAction(null)}>
                {t('cancel')}
              </Button>
              <Button variant="primary" size="m" onClick={confirmPending}>
                {t(
                  confirmAction === 'fork' ? 'forkConfirmAction' : 'regenerateConfirmAction'
                )}
              </Button>
            </>
          }
        >
          <div className={styles.confirmText}>
            {t(
              confirmAction === 'fork'
                ? 'forkConfirmDescription'
                : 'regenerateConfirmDescription'
            )}
          </div>
        </Modal>
      ) : null}
    </div>
  )
})
