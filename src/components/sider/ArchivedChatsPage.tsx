import clsx from 'clsx'
import { useMemo } from 'react'
import { useTranslate } from '../../i18n/index.js'
import { archiveSession, selectSession, useChatStore } from '../../services/chat/store.js'
import { formatDate } from '../../utils/format.js'
import { haptic } from '../../services/haptics.js'
import { IconArrowLeftOutline20 } from '../base/icons.js'
import { IconButton } from '../base/IconButton.js'
import { showToast } from '../base/toastState.js'
import { closeArchivePage, useArchivePage } from './archivePageState.js'
import styles from './ArchivedChatsPage.module.css'

/** 归档独立页：点整行恢复并打开会话；点“恢复”只把它送回主列表。 */
export const ArchivedChatsPage = () => {
  const t = useTranslate()
  const open = useArchivePage((state) => state.open)
  const closing = useArchivePage((state) => state.closing)
  const sessions = useChatStore((state) => state.sessions)
  const archived = useMemo(
    () =>
      sessions
        .filter((session) => session.archived === true)
        .sort(
          (a, b) =>
            (Number.isFinite(b.updatedAt) ? b.updatedAt : 0) -
            (Number.isFinite(a.updatedAt) ? a.updatedAt : 0)
        ),
    [sessions]
  )

  if (!open) {
    return null
  }

  const restore = (id: string, openChat: boolean) => {
    if (!archiveSession(id, false)) {
      return
    }
    haptic('confirm')
    showToast({ key: 'chatRestored' })
    if (openChat) {
      selectSession(id)
      closeArchivePage()
    }
  }

  return (
    <div className={clsx(styles.page, closing && styles.closing)}>
      <div className={styles.header}>
        <div className={styles.headerInner}>
          <IconButton
            size="xl"
            tone="primary"
            icon={<IconArrowLeftOutline20 />}
            aria-label={t('back')}
            onClick={() => {
              haptic()
              closeArchivePage()
            }}
          />
          <div className={styles.title}>{t('archivedChats')}</div>
        </div>
      </div>
      <div className={styles.body}>
        <div className={styles.bodyInner}>
          <div className={styles.description}>{t('archivedChatsDescription')}</div>
          {archived.length === 0 ? (
            <div className={styles.empty}>{t('archivedChatsEmpty')}</div>
          ) : (
            <div className={styles.list}>
              {archived.map((session) => (
                <div key={session.id} className={styles.row}>
                  <button
                    type="button"
                    className={styles.open}
                    onClick={() => restore(session.id, true)}
                  >
                    <span className={styles.rowTitle}>{session.title || t('untitledChat')}</span>
                    <span className={styles.rowDate}>
                      {formatDate(session.updatedAt, '/') ?? ''}
                    </span>
                  </button>
                  <button
                    type="button"
                    className={styles.restore}
                    onClick={() => restore(session.id, false)}
                  >
                    {t('restore')}
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
