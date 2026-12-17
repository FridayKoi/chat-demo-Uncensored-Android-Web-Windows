import {
  IconMenuOutline20,
  IconNewChatOutline20,
  IconPromptOutline20,
  IconSearchOutline20,
} from '../base/icons.js'
import { useTranslate } from '../../i18n/index.js'
import { newChat } from '../../services/chat/store.js'
import { IconButton } from '../base/IconButton.js'
import { openMessageSearch } from '../messages/messageSearchState.js'
import { openMobileSider } from '../sider/mobileSiderState.js'
import { openSessionPrompt } from './sessionPromptState.js'
import { haptic } from '../../services/haptics.js'
import styles from './MobileHeader.module.css'

/** 移动端顶栏：左侧菜单打开侧边栏；会话页再显示标题、提示词入口与开启新对话 */
export const MobileHeader = ({ title, sessionId }: { title?: string; sessionId?: string }) => {
  const t = useTranslate()
  return (
    <div className={styles.header}>
      <IconButton
        size="xl"
        tone="primary"
        icon={<IconMenuOutline20 />}
        aria-label={t('expandSiderbarButton')}
        onClick={() => {
          haptic()
          openMobileSider()
        }}
      />
      {title === undefined ? null : (
        <>
          <div className={styles.title}>{title}</div>
          {sessionId ? (
            <IconButton
              size="xl"
              tone="primary"
              icon={<IconSearchOutline20 />}
              aria-label={t('messageSearch')}
              onClick={() => {
                haptic()
                openMessageSearch(sessionId)
              }}
            />
          ) : null}
          {sessionId ? (
            <IconButton
              size="xl"
              tone="primary"
              icon={<IconPromptOutline20 />}
              tooltip={t('sessionPromptButton')}
              onClick={() => {
                haptic()
                openSessionPrompt(sessionId)
              }}
            />
          ) : null}
          <IconButton
            size="xl"
            tone="primary"
            icon={<IconNewChatOutline20 />}
            aria-label={t('newChat')}
            onClick={() => {
              haptic('confirm')
              newChat()
            }}
          />
        </>
      )}
    </div>
  )
}
