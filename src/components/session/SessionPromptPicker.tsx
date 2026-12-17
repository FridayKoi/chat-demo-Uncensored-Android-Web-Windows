import clsx from 'clsx'
import { IconCheckOutline16, IconPromptOutline16 } from '../base/icons.js'
import { Modal } from '../base/Modal.js'
import { useTranslate } from '../../i18n/index.js'
import { setSessionSystemPrompt, useChatStore } from '../../services/chat/store.js'
import { setDraftSystemPrompt, useDrafts } from '../../services/chat/drafts.js'
import { useSettings } from '../../services/settings.js'
import { openSettings } from '../settings/settingsDialogState.js'
import { haptic } from '../../services/haptics.js'
import { closeSessionPrompt, useSessionPrompt } from './sessionPromptState.js'
import styles from './SessionPromptPicker.module.css'

/** 本对话使用哪份系统提示词；选择只影响当前会话，新对话在发送时写入会话。 */
export const SessionPromptPicker = () => {
  const visible = useSessionPrompt((state) => state.visible)
  const sessionId = useSessionPrompt((state) => state.sessionId)
  const t = useTranslate()
  const prompts = useSettings((state) => state.systemPrompts)
  const activePromptId = useSettings((state) => state.activeSystemPromptId)
  const draftPromptId = useDrafts(
    (state) => state.drafts.get(null)?.systemPromptId ?? null
  )
  const session = useChatStore((state) =>
    sessionId ? state.sessionCache[sessionId] : undefined
  )
  const summary = useChatStore((state) =>
    sessionId ? state.sessions.find((item) => item.id === sessionId) : undefined
  )
  const currentId =
    sessionId === null
      ? draftPromptId
      : (session?.systemPromptId ?? summary?.systemPromptId ?? null)
  const activePrompt = prompts.find((prompt) => prompt.id === activePromptId) ?? prompts[0]
  const globalName = activePrompt?.name ?? t('settingsPromptBuiltin')
  const newChat = sessionId === null

  if (!visible) {
    return null
  }

  const select = (promptId: string | null) => {
    haptic()
    if (sessionId === null) {
      setDraftSystemPrompt(null, promptId)
    } else {
      setSessionSystemPrompt(sessionId, promptId)
    }
    closeSessionPrompt()
  }

  return (
    <Modal
      title={t(newChat ? 'newChatPromptTitle' : 'promptPickerTitle')}
      className={styles.modal}
      onClose={closeSessionPrompt}
    >
      <div className={styles.description}>
        {t(newChat ? 'promptPickerNewDescription' : 'promptPickerDescription')}
      </div>
      <div className={styles.list} role="listbox" aria-label={t('promptPickerTitle')}>
        <button
          type="button"
          role="option"
          aria-selected={currentId === null}
          className={clsx(styles.item, currentId === null && styles.itemActive)}
          onClick={() => select(null)}
        >
          <span className={styles.itemMain}>
            <span className={styles.itemTitle}>{t('promptPickerFollowGlobal')}</span>
            <span className={styles.itemMeta}>
              {t('promptPickerGlobalValue', { name: globalName })}
            </span>
          </span>
          {currentId === null ? <IconCheckOutline16 /> : null}
        </button>
        {prompts.map((prompt) => {
          const selected = currentId === prompt.id
          return (
            <button
              key={prompt.id}
              type="button"
              role="option"
              aria-selected={selected}
              className={clsx(styles.item, selected && styles.itemActive)}
              onClick={() => select(prompt.id)}
            >
              <span className={styles.itemMain}>
                <span className={styles.itemTitle}>{prompt.name}</span>
                <span className={styles.itemMeta}>
                  {prompt.content.trim()
                    ? prompt.content.trim().slice(0, 100)
                    : t('settingsPromptBuiltin')}
                </span>
              </span>
              {selected ? <IconCheckOutline16 /> : null}
            </button>
          )
        })}
      </div>
      {!prompts.length ? <div className={styles.empty}>{t('promptPickerEmpty')}</div> : null}
      <button
        type="button"
        className={styles.manage}
        onClick={() => {
          closeSessionPrompt()
          openSettings('prompts')
        }}
      >
        <IconPromptOutline16 />
        {t('promptPickerManage')}
      </button>
    </Modal>
  )
}
