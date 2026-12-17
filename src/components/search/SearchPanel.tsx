import { useEffect, useState } from 'react'
import { useTranslate } from '../../i18n/index.js'
import { IconCloseOutline16 } from '../base/icons.js'
import { IconButton } from '../base/IconButton.js'
import { closeSearchPanel, useSearchPanel } from './searchPanelState.js'
import { SourceCard } from './SourceCard.js'
import styles from './SearchPanel.module.css'

const EXIT_MS = 180

/** 右侧「搜索结果」面板；关闭时保留快照播放收起动画 */
export const SearchPanel = () => {
  const t = useTranslate()
  const entry = useSearchPanel((state) => state.entry)
  const sources = useSearchPanel((state) => state.sources)
  const [snapshot, setSnapshot] = useState<{ entry: string; sources: typeof sources } | null>(
    null
  )
  const [closing, setClosing] = useState(false)

  useEffect(() => {
    if (entry) {
      setSnapshot({ entry, sources })
      setClosing(false)
    }
  }, [entry, sources])

  useEffect(() => {
    if (entry || !snapshot) {
      return
    }
    setClosing(true)
    const timer = window.setTimeout(() => {
      setSnapshot(null)
      setClosing(false)
    }, EXIT_MS)
    return () => window.clearTimeout(timer)
  }, [entry, snapshot])

  if (!snapshot) {
    return null
  }
  return (
    <aside className={closing ? `${styles.panel} ${styles.closing}` : styles.panel}>
      <div className={styles.header}>
        <div role="heading" className={styles.title}>
          {t('searchResult')}
        </div>
        <IconButton
          icon={<IconCloseOutline16 />}
          aria-label={t('close')}
          onClick={closeSearchPanel}
        />
      </div>
      <div className={styles.content}>
        {snapshot.sources.map((source) => (
          <SourceCard key={source.url} source={source} className={styles.item} />
        ))}
      </div>
    </aside>
  )
}
