import whaleUrl from '../../assets/logo.png'
import clsx from 'clsx'
import { useEffect, useState } from 'react'
import { useIsMobile } from '../../app/viewport.js'
import { useTranslate } from '../../i18n/index.js'
import { useSettings } from '../../services/settings.js'
import { ChatInput } from '../chatInput/ChatInput.js'
import { openSettings } from '../settings/settingsDialogState.js'
import { MobileHeader } from './MobileHeader.js'
import styles from './Welcome.module.css'

/** 冷启动第一次进入欢迎页时，等鲸鱼图解码后整页一起渐显；之后再打开新对话不重复淡入。 */
let welcomeRevealed = false

/** 新对话：问候语 + 输入框。桌面端居中；移动端输入框吸底 */
export const Welcome = () => {
  const t = useTranslate()
  const isMobile = useIsMobile()
  const apiKey = useSettings((state) => state.apiKey)
  const [revealed, setRevealed] = useState(welcomeRevealed)
  useEffect(() => {
    if (welcomeRevealed) {
      return
    }
    let cancelled = false
    const reveal = () => {
      if (cancelled) {
        return
      }
      welcomeRevealed = true
      setRevealed(true)
    }
    const image = new Image()
    image.onload = reveal
    image.onerror = reveal
    image.src = whaleUrl
    if (image.complete) {
      reveal()
    }
    return () => {
      cancelled = true
      image.onload = null
      image.onerror = null
    }
  }, [])
  return (
    <div className={clsx(styles.container, revealed && styles.revealed)}>
      {isMobile ? <MobileHeader /> : null}
      <div className={styles.welcome}>
        <div className={styles.hero}>
          <img className={styles.whale} src={whaleUrl} alt="" draggable={false} />
          <div className={styles.greeting}>{t('welcomeMessageChat250808')}</div>
        </div>
        {!apiKey ? (
          <button
            type="button"
            className={styles.apiKeyNotice}
            onClick={() => openSettings('providers')}
          >
            {t('apiKeyMissingNotice')}
          </button>
        ) : null}
        <ChatInput sessionId={null} />
        {isMobile ? <div className={styles.caveat}>{t('contentCaveat')}</div> : null}
      </div>
    </div>
  )
}
