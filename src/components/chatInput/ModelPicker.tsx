import clsx from 'clsx'
import { useTranslate } from '../../i18n/index.js'
import { defaultModelFor, isOpenAIProtocol, useSettings } from '../../services/settings.js'
import { setSessionProvider, useChatStore } from '../../services/chat/store.js'
import { setDraftProvider, useDrafts } from '../../services/chat/drafts.js'
import { haptic } from '../../services/haptics.js'
import { IconCheckOutline16 } from '../base/icons.js'
import { Button } from '../base/Button.js'
import { Modal } from '../base/Modal.js'
import { openSettings } from '../settings/settingsDialogState.js'
import { closeModelPicker, useModelPicker } from './modelPickerState.js'
import styles from './ModelPicker.module.css'

/** 模型快速切换：底部列出全部服务商；已有会话只改本会话，新对话写进草稿。 */
export const ModelPicker = () => {
  const t = useTranslate()
  const open = useModelPicker((state) => state.open)
  const sessionId = useModelPicker((state) => state.sessionId)
  const providers = useSettings((state) => state.providers)
  const activeProviderId = useSettings((state) => state.activeProviderId)
  const sessionProviderId = useChatStore((state) =>
    sessionId ? state.sessionCache[sessionId]?.providerId : undefined
  )
  const draftProviderId = useDrafts((state) => state.drafts.get(null)?.providerId ?? null)
  if (!open) {
    return null
  }
  const targetId =
    sessionId === null ? draftProviderId ?? activeProviderId : sessionProviderId ?? activeProviderId
  const active =
    providers.find((provider) => provider.id === targetId) ??
    providers.find((provider) => provider.id === activeProviderId) ??
    providers[0]
  return (
    <Modal
      sheet
      closable
      title={t('modelPickerTitle')}
      onClose={closeModelPicker}
      footer={
        <Button
          variant="outlined"
          size="m"
          onClick={() => {
            closeModelPicker()
            openSettings('providers')
          }}
        >
          {t('modelPickerManage')}
        </Button>
      }
    >
      <div className={styles.list}>
        {providers.map((provider) => {
          const current = provider.id === active?.id
          return (
            <button
              key={provider.id}
              type="button"
              className={clsx(styles.item, current && styles.current)}
              aria-pressed={current}
              onClick={() => {
                haptic()
                if (sessionId === null) {
                  setDraftProvider(null, provider.id)
                } else {
                  setSessionProvider(sessionId, provider.id)
                }
                closeModelPicker()
              }}
            >
              <span
                className={clsx(
                  styles.dot,
                  isOpenAIProtocol(provider.protocol) && styles.dotOpenAI
                )}
              />
              <span className={styles.text}>
                <span className={styles.name}>{provider.name}</span>
                <span className={styles.model}>
                  {provider.model.trim() || defaultModelFor(provider.protocol)}
                  {' · '}
                  {provider.protocol === 'openai'
                    ? t('settingsProviderProtocolOpenAI')
                    : t('settingsProviderProtocolAnthropic')}
                </span>
              </span>
              {current ? (
                <span className={styles.check}>
                  <IconCheckOutline16 />
                </span>
              ) : null}
            </button>
          )
        })}
      </div>
      <p className={styles.hint}>{t('modelPickerHint')}</p>
    </Modal>
  )
}
