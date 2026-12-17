import clsx from 'clsx'
import { useIsMobile } from '../../app/viewport.js'
import { useTranslate } from '../../i18n/index.js'
import { useSettings } from '../../services/settings.js'
import type { Session } from '../../services/chat/types.js'
import { IconPromptOutline16, IconSearchOutline16 } from '../base/icons.js'
import { IconButton } from '../base/IconButton.js'
import { ChatInput } from '../chatInput/ChatInput.js'
import { MessageList } from '../messages/MessageList.js'
import { MessageSearch } from '../messages/MessageSearch.js'
import { openMessageSearch } from '../messages/messageSearchState.js'
import { MobileHeader } from './MobileHeader.js'
import { openSessionPrompt } from './sessionPromptState.js'
import styles from './SessionView.module.css'

/** 会话页：标题栏（移动端为顶栏）+ 消息列表，输入框吸底 */
export const SessionView = ({
  session,
  streaming,
  siderCollapsed,
}: {
  session: Session
  streaming: boolean
  siderCollapsed: boolean
}) => {
  const t = useTranslate()
  const isMobile = useIsMobile()
  const prompts = useSettings((state) => state.systemPrompts)
  const activePromptId = useSettings((state) => state.activeSystemPromptId)
  const currentPrompt = session.systemPromptId
    ? prompts.find((prompt) => prompt.id === session.systemPromptId)
    : prompts.find((prompt) => prompt.id === activePromptId) ?? prompts[0]
  const promptName = currentPrompt?.name ?? t('settingsPromptBuiltin')
  const title = session.title || t('untitledChat')
  return (
    <div className={styles.view}>
      {isMobile ? (
        <MobileHeader title={title} sessionId={session.id} />
      ) : (
        <div className={styles.header}>
          <div className={clsx(styles.title, siderCollapsed && styles.withCollapsedSider)}>
            {title}
          </div>
          <IconButton
            icon={<IconSearchOutline16 />}
            tooltip={t('messageSearch')}
            onClick={() => openMessageSearch(session.id)}
          />
          <button
            type="button"
            className={styles.promptButton}
            onClick={() => openSessionPrompt(session.id)}
          >
            <IconPromptOutline16 />
            <span>{promptName}</span>
          </button>
        </div>
      )}
      <MessageSearch session={session} streaming={streaming} />
      <div className={styles.contentShift}>
        <MessageList
          key={session.id}
          session={session}
          streaming={streaming}
          footer={
            <div className={styles.inputContainer}>
              <ChatInput sessionId={session.id} />
              <div className={styles.caveat}>{t('contentCaveat')}</div>
            </div>
          }
        />
      </div>
    </div>
  )
}
