import { useState } from 'react'
import whaleUrl from '../../assets/logo.png'
import { aboutLinks, AUTHOR_URL, getAppVersion, getAppVersionCode, UPSTREAM_REPO } from '../../app/appInfo.js'
import { checkForUpdate } from '../../services/update.js'
import { useTranslate } from '../../i18n/index.js'
import { IconChevronRightOutline14, IconRightUpOutline14 } from '../base/icons.js'
import { setSettingsPage } from './settingsDialogState.js'
import styles from './AboutPage.module.css'

const openExternal = (url: string) => {
  const host = window as Window & { DSChatNative?: unknown }
  if (host.DSChatNative) {
    // Android WebView：主框架跳转由 shouldOverrideUrlLoading 拦截后交给系统浏览器。
    window.location.href = url
    return
  }
  window.open(url, '_blank', 'noopener,noreferrer')
}

const AboutLink = ({ label, href }: { label: string; href: string }) => (
  <a
    className={styles.link}
    href={href}
    target="_blank"
    rel="noopener noreferrer"
    onClick={(event) => {
      event.preventDefault()
      openExternal(href)
    }}
  >
    <span>{label}</span>
    <IconRightUpOutline14 />
  </a>
)

const AboutEntry = ({
  label,
  description,
  onClick,
}: {
  label: string
  description: string
  onClick: () => void
}) => (
  <button type="button" className={styles.entry} onClick={onClick}>
    <span className={styles.entryText}>
      <span className={styles.entryLabel}>{label}</span>
      <span className={styles.entryDescription}>{description}</span>
    </span>
    <IconChevronRightOutline14 />
  </button>
)

/** 把引流关键词（无审查 / 越狱 / 破甲）渲染成渐变流动高亮。 */
const HIGHLIGHT_WORDS = /(无审查版?|越狱|破甲|uncensored|jailbreak|prompt-breaking)/gi

const HighlightKeywords = ({ text }: { text: string }) => (
  <>
    {text.split(HIGHLIGHT_WORDS).map((part, index) =>
      index % 2 === 1 ? (
        <span key={index} className={styles.highlight}>
          {part}
        </span>
      ) : (
        part
      )
    )}
  </>
)

/** 设置 → 关于本应用：应用信息、链接、隐私与免责声明入口。 */
export const AboutPage = () => {
  const t = useTranslate()
  const version = getAppVersion()
  const [updateStatus, setUpdateStatus] = useState<
    'idle' | 'checking' | 'latest' | 'available' | 'error'
  >('idle')
  const [updateVersion, setUpdateVersion] = useState('')
  const canCheckUpdate = aboutLinks !== null && getAppVersionCode() > 0
  const updateDescription =
    updateStatus === 'checking'
      ? t('settingsAboutCheckingUpdate')
      : updateStatus === 'latest'
        ? t('settingsAboutUpToDate', { version })
        : updateStatus === 'available'
          ? t('settingsAboutUpdateAvailable', { version: updateVersion })
          : updateStatus === 'error'
            ? t('settingsAboutUpdateFailed')
            : t('settingsAboutCheckUpdateDesc', { version })

  const checkUpdate = async () => {
    if (updateStatus === 'checking') {
      return
    }
    setUpdateStatus('checking')
    const result = await checkForUpdate()
    if (result.status === 'available') {
      const nextVersion =
        result.manifest.versionName || String(result.manifest.versionCode ?? '')
      setUpdateVersion(nextVersion)
      setUpdateStatus('available')
      const url =
        result.manifest.releaseUrl || result.manifest.apkUrl || aboutLinks?.releases
      if (url) {
        openExternal(url)
      }
      return
    }
    setUpdateStatus(result.status === 'latest' ? 'latest' : 'error')
  }

  return (
    <div className={styles.page}>
      <div className={styles.hero}>
        <img className={styles.logo} src={whaleUrl} alt="" draggable={false} />
        <div className={styles.name}>{t('appName')}</div>
        <div className={styles.meta}>
          {version ? <span>{t('settingsAboutVersion', { version })}</span> : null}
          <span className={styles.badge}>{t('settingsAboutUnofficial')}</span>
        </div>
        <p className={styles.tagline}>{t('settingsAboutTagline')}</p>
      </div>

      <div className={styles.chips}>
        <span className={styles.chip}>{t('settingsAboutChipLocal')}</span>
        <span className={styles.chip}>{t('settingsAboutChipByok')}</span>
        <span className={styles.chip}>{t('settingsAboutChipPlatforms')}</span>
      </div>

      <section className={styles.section}>
        <div className={styles.sectionTitle}>{t('settingsAboutIntroTitle')}</div>
        <div className={styles.card}>
          <p className={styles.text}>
            <HighlightKeywords text={t('settingsAboutIntroBody')} />
          </p>
        </div>
      </section>

      <section className={styles.section}>
        <div className={styles.sectionTitle}>{t('settingsAboutPlatformsTitle')}</div>
        <div className={styles.card}>
          <p className={styles.text}>{t('settingsAboutPlatformsBody')}</p>
        </div>
      </section>

      <section className={styles.section}>
        <div className={styles.sectionTitle}>{t('settingsAboutLinksTitle')}</div>
        <div className={styles.card}>
          {AUTHOR_URL ? (
            <AboutLink label={t('settingsAboutAuthor')} href={AUTHOR_URL} />
          ) : null}
          {aboutLinks ? (
            <>
              <AboutLink label={t('settingsAboutRepo')} href={aboutLinks.repo} />
              <AboutLink label={t('settingsAboutStar')} href={aboutLinks.repo} />
              <AboutLink label={t('settingsAboutReleases')} href={aboutLinks.releases} />
              <AboutLink label={t('settingsAboutIssues')} href={aboutLinks.issues} />
              <AboutLink label={t('settingsAboutLicense')} href={aboutLinks.license} />
            </>
          ) : null}
          <AboutLink label={t('settingsAboutUpstream')} href={UPSTREAM_REPO} />
        </div>
        <p className={styles.note}>{t('settingsAboutLicenseNote')}</p>
      </section>

      {canCheckUpdate ? (
        <section className={styles.section}>
          <div className={styles.sectionTitle}>{t('settingsAboutUpdateSection')}</div>
          <div className={styles.card}>
            <AboutEntry
              label={t('settingsAboutCheckUpdate')}
              description={updateDescription}
              onClick={() => void checkUpdate()}
            />
          </div>
        </section>
      ) : null}

      <section className={styles.section}>
        <div className={styles.sectionTitle}>{t('settingsAboutPoliciesTitle')}</div>
        <div className={styles.card}>
          <AboutEntry
            label={t('settingsAboutPrivacyTitle')}
            description={t('settingsAboutPrivacyEntryDesc')}
            onClick={() => setSettingsPage('about-privacy')}
          />
          <AboutEntry
            label={t('settingsAboutDisclaimerTitle')}
            description={t('settingsAboutDisclaimerEntryDesc')}
            onClick={() => setSettingsPage('about-disclaimer')}
          />
        </div>
      </section>

      <div className={styles.footer}>{t('settingsAboutFooter')}</div>
    </div>
  )
}

/** 设置 → 关于 → 隐私与数据。 */
export const AboutPrivacyPage = () => {
  const t = useTranslate()
  return (
    <div className={styles.page}>
      <div className={styles.card}>
        <p className={styles.text}>{t('settingsAboutPrivacyBody')}</p>
        <ul className={styles.bullets}>
          <li>{t('settingsAboutPrivacyLocal')}</li>
          <li>{t('settingsAboutPrivacyKey')}</li>
          <li>{t('settingsAboutPrivacyProvider')}</li>
        </ul>
      </div>
    </div>
  )
}

/** 设置 → 关于 → 免责声明。 */
export const AboutDisclaimerPage = () => {
  const t = useTranslate()
  return (
    <div className={styles.page}>
      <div className={styles.card}>
        <p className={styles.text}>{t('settingsAboutDisclaimerBody')}</p>
      </div>
    </div>
  )
}
