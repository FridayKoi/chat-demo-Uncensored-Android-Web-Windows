import clsx from 'clsx'
import { useState } from 'react'
import { IconEditOutline16, IconTrashOutline16 } from '../base/icons.js'
import { Button } from '../base/Button.js'
import { IconButton } from '../base/IconButton.js'
import { Modal } from '../base/Modal.js'
import { showToast } from '../base/toastState.js'
import { useTranslate } from '../../i18n/index.js'
import {
  addSystemPrompt,
  removeSystemPrompt,
  setActiveSystemPrompt,
  updateSystemPrompt,
  useSettings,
  type SystemPromptPreset,
} from '../../services/settings.js'
import { editPrompt, setSettingsPage } from './settingsDialogState.js'
import styles from './Settings.module.css'

/** 设置 → 系统提示词：保存多份命名提示词，并指定全局默认。 */
export const SystemPromptsPanel = () => {
  const t = useTranslate()
  const prompts = useSettings((state) => state.systemPrompts)
  const activeId = useSettings((state) => state.activeSystemPromptId)
  const active = prompts.find((prompt) => prompt.id === activeId) ?? prompts[0]
  const [deleting, setDeleting] = useState<SystemPromptPreset | null>(null)

  return (
    <>
      <div className={styles.providerIntro}>
        <div className={styles.label}>{t('settingsPromptsLabel')}</div>
        <div className={styles.description}>{t('settingsPromptsDescription')}</div>
      </div>

      {prompts.length ? (
        <div className={styles.providerList}>
          {prompts.map((prompt) => {
            const isActive = prompt.id === active?.id
            const preview = prompt.content.trim()
            return (
              <div
                key={prompt.id}
                className={clsx(styles.providerCard, isActive && styles.providerCardActive)}
              >
                <div className={styles.providerTop}>
                  <div className={styles.providerName}>{prompt.name}</div>
                  {isActive ? (
                    <span className={styles.providerBadge}>{t('settingsPromptActive')}</span>
                  ) : null}
                  <div className={styles.providerActions}>
                    <IconButton
                      size="m"
                      icon={<IconEditOutline16 />}
                      tooltip={t('settingsPromptEdit')}
                      onClick={() => editPrompt(prompt.id)}
                    />
                    <IconButton
                      size="m"
                      icon={<IconTrashOutline16 />}
                      tooltip={t('settingsPromptDelete')}
                      onClick={() => setDeleting(prompt)}
                    />
                  </div>
                </div>
                <div className={styles.providerMeta}>
                  {preview ? preview.slice(0, 140) : t('settingsPromptBuiltin')}
                </div>
                {!isActive ? (
                  <div className={styles.providerFooter}>
                    <Button
                      variant="outlined"
                      size="s"
                      className={styles.cellButton}
                      onClick={() => {
                        setActiveSystemPrompt(prompt.id)
                        showToast({ key: 'settingsPromptDefaultSet' })
                      }}
                    >
                      {t('settingsPromptSetActive')}
                    </Button>
                  </div>
                ) : null}
              </div>
            )
          })}
        </div>
      ) : (
        <div className={styles.providerEmpty}>{t('settingsPromptEmpty')}</div>
      )}

      <div className={styles.providerAddRow}>
        <Button variant="outlined" size="m" onClick={() => editPrompt(null)}>
          {t('settingsPromptAdd')}
        </Button>
      </div>

      {deleting ? (
        <Modal
          title={t('settingsPromptDeleteTitle')}
          className={styles.deleteConfirm}
          onClose={() => setDeleting(null)}
          footer={
            <div className={styles.deleteActions}>
              <Button variant="outlined" autoFocus onClick={() => setDeleting(null)}>
                {t('cancel')}
              </Button>
              <Button
                variant="danger"
                onClick={() => {
                  removeSystemPrompt(deleting.id)
                  setDeleting(null)
                  showToast({ key: 'settingsPromptDeleted' })
                }}
              >
                {t('settingsPromptDelete')}
              </Button>
            </div>
          }
        >
          {t('settingsPromptDeleteDescription', { name: deleting.name })}
        </Modal>
      ) : null}
    </>
  )
}

/** 系统提示词编辑独立二级页。 */
export const PromptEditorPage = ({ promptId }: { promptId: string | null }) => {
  const t = useTranslate()
  const prompts = useSettings((state) => state.systemPrompts)
  const prompt = promptId ? prompts.find((item) => item.id === promptId) ?? null : null
  const [name, setName] = useState(prompt?.name ?? '')
  const [content, setContent] = useState(prompt?.content ?? '')
  const [error, setError] = useState<string | null>(null)

  const save = () => {
    if (!name.trim()) {
      setError(t('settingsPromptRequired'))
      return
    }
    if (prompt) {
      updateSystemPrompt(prompt.id, name, content)
    } else {
      addSystemPrompt(name, content)
    }
    setSettingsPage('prompts')
    showToast({ key: 'settingsPromptSaved' })
  }

  return (
    <div className={styles.providerEditorPage}>
      <div className={styles.providerIntro}>
        <div className={styles.label}>{t('settingsPromptsLabel')}</div>
        <div className={styles.description}>{t('settingsPromptsDescription')}</div>
      </div>
      <div className={styles.providerEditor}>
        <label className={styles.providerField}>
          <span className={styles.providerFieldLabel}>{t('settingsPromptName')}</span>
          <input
            className={styles.providerInput}
            value={name}
            placeholder={t('settingsPromptNamePlaceholder')}
            autoComplete="off"
            onChange={(event) => setName(event.target.value)}
          />
        </label>
        <label className={styles.providerField}>
          <span className={styles.providerFieldLabel}>{t('settingsPromptContent')}</span>
          <textarea
            className={styles.systemPrompt}
            rows={10}
            value={content}
            placeholder={t('settingsPromptContentPlaceholder')}
            spellCheck={false}
            onChange={(event) => setContent(event.target.value)}
          />
        </label>
        <div className={styles.providerHint}>{t('settingsPromptContentHint')}</div>
        {error ? <div className={styles.error}>{error}</div> : null}
        <div className={styles.providerFormActions}>
          <Button variant="outlined" size="m" onClick={() => setSettingsPage('prompts')}>
            {t('cancel')}
          </Button>
          <Button variant="primary" size="m" onClick={save}>
            {t('settingsPromptSave')}
          </Button>
        </div>
      </div>
    </div>
  )
}
