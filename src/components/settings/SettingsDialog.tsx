import clsx from 'clsx'
import { useEffect, useLayoutEffect, useRef, useState, type AnimationEvent, type ReactNode } from 'react'
import { flushSync } from 'react-dom'
import {
  IconArrowLeftOutline20,
  IconChevronRightOutline14,
  IconDarkOutline16,
  IconDataOutline16,
  IconDownloadOutline16,
  IconFollowsystemOutline16,
  IconFontOutline16,
  IconGlobeLanguageOutline14,
  IconInfoOutline16,
  IconLightOutline16,
  IconLinkOutline16,
  IconLoadingOutline16,
  IconPromptOutline16,
  IconSettingsOutline16,
  IconSpeakerOutline16,
  IconThinkOutline16,
  IconUploadOutline14,
} from '../base/icons.js'
import {
  BackupError,
  clearHistory,
  exportHistory,
  importHistory,
} from '../../services/chat/backup.js'
import { saveFile } from '../../services/fileSave.js'
import { useIsMobile } from '../../app/viewport.js'
import { useChatStore } from '../../services/chat/store.js'
import {
  setAutoCollapseThinking,
  setAutoExpandThinking,
  setFontScale,
  setLocale,
  setThemePreference,
  setTtsVoice,
  useSettings,
  type FontScale,
  type ThemePreference,
} from '../../services/settings.js'
import { useTranslate, type TranslationKey, type TranslationMessage } from '../../i18n/index.js'
import { Button } from '../base/Button.js'
import { IconButton } from '../base/IconButton.js'
import { Modal } from '../base/Modal.js'
import { Select } from '../base/Select.js'
import { Slider } from '../base/Slider.js'
import { Switch } from '../base/Switch.js'
import { showToast } from '../base/toastState.js'
import { AboutDisclaimerPage, AboutPage, AboutPrivacyPage } from './AboutPage.js'
import { getAppVersion } from '../../app/appInfo.js'
import { ProvidersPanel, ProviderEditorPage } from './Providers.js'
import { SystemPromptsPanel, PromptEditorPage } from './SystemPrompts.js'
import {
  SETTINGS_HASH,
  closeSettings,
  setSettingsPage,
  settingsBack,
  useSettingsDialog,
  type SettingsPage,
  type SettingsSection,
} from './settingsDialogState.js'
import styles from './Settings.module.css'

/** 预测性返回手势提交后，跳过 React 自己的页面切换动画（当前页已经滑出屏幕）。 */
let suppressNextPageTransition = false
/** 预测性返回关闭设置页时，跳过退场动画（页面已经滑到屏幕外）。 */
let skipNextCloseAnimation = false

/** 设置内返回的目标页；chat 表示关闭设置回到会话。 */
const backTargetFor = (page: SettingsPage): SettingsPage | 'chat' => {
  if (page === 'home') {
    return 'chat'
  }
  if (page === 'provider-edit') {
    return 'providers'
  }
  if (page === 'prompt-edit') {
    return 'prompts'
  }
  if (page === 'about-privacy' || page === 'about-disclaimer') {
    return 'about'
  }
  return 'home'
}

/**
 * 设置弹窗：分「通用设置」（主题、语言、字体）、「服务商」（API 地址 / Key / 模型）、
 * 「系统提示词」（多份预设与默认项）与「数据管理」（导入、导出、删除）。
 * 桌面端为居中弹窗、左侧导航；移动端为独立全屏页，首页按 DS App 的分组卡片排列。
 */
export const SettingsDialog = () => {
  const open = useSettingsDialog((state) => state.open)
  const historyImport = useHistoryImport()
  // 关闭时先保留页面播放退场动画，再卸载。
  const [visible, setVisible] = useState(open)
  const [closing, setClosing] = useState(false)

  useEffect(() => {
    // 刷新后如果 URL 仍停在设置页，恢复页面；返回键则通过 hash 回退关闭。
    if (location.hash === SETTINGS_HASH && !useSettingsDialog.getState().open) {
      useSettingsDialog.setState({ open: true, section: 'general' })
    }
    const onHashChange = () => {
      if (location.hash !== SETTINGS_HASH && useSettingsDialog.getState().open) {
        useSettingsDialog.setState({ open: false })
      }
    }
    window.addEventListener('hashchange', onHashChange)
    return () => window.removeEventListener('hashchange', onHashChange)
  }, [])

  useEffect(() => {
    if (open) {
      setVisible(true)
      setClosing(false)
      return
    }
    if (skipNextCloseAnimation) {
      // 预测性返回已经把页面滑出屏幕，直接卸载，不再播放一次退场动画。
      skipNextCloseAnimation = false
      setClosing(false)
      setVisible(false)
      return
    }
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    setClosing(true)
    const timer = setTimeout(
      () => {
        setVisible(false)
        setClosing(false)
      },
      reduce ? 0 : 240
    )
    return () => clearTimeout(timer)
  }, [open])

  return visible ? <SettingsContent historyImport={historyImport} closing={closing} /> : null
}

const sections: { value: SettingsSection; label: TranslationKey; icon: ReactNode }[] = [
  {
    value: 'general',
    label: 'settingDialogAsideGeneralOptionLabel',
    icon: <IconSettingsOutline16 />,
  },
  {
    value: 'providers',
    label: 'settingDialogAsideProviderOptionLabel',
    icon: <IconLinkOutline16 />,
  },
  { value: 'prompts', label: 'settingDialogAsidePromptOptionLabel', icon: <IconPromptOutline16 /> },
  { value: 'data', label: 'settingDialogAsideDataOptionLabel', icon: <IconDataOutline16 /> },
  { value: 'about', label: 'settingDialogAsideAboutOptionLabel', icon: <IconInfoOutline16 /> },
]

const SettingsContent = ({
  historyImport,
  closing,
}: {
  historyImport: ReturnType<typeof useHistoryImport>
  closing: boolean
}) => {
  const t = useTranslate()
  const isMobile = useIsMobile()
  const initialSection = useSettingsDialog.getState().section
  // 桌面端按分组切换；移动端首页是分组卡片，服务商/提示词/字体进入二级页。
  const [section, setSection] = useState<SettingsSection>(initialSection)
  const page = useSettingsDialog((state) => state.page)
  const editId = useSettingsDialog((state) => state.editId)
  const [transition, setTransition] = useState<{
    from: SettingsPage
    to: SettingsPage
  } | null>(null)
  const [preview, setPreview] = useState<{ target: SettingsPage | 'chat' } | null>(null)
  const pageRef = useRef<HTMLDivElement | null>(null)
  // 设置内各页面的滚动位置：切换页面 / 返回 / 预测性返回预览时恢复，避免回到顶部。
  const scrollPositions = useRef(new Map<SettingsPage, number>())
  const previousPageRef = useRef(page)
  const historyDelete = useHistoryDelete()
  const replacingHistory = useChatStore((state) => state.importingHistory)
  const historyBusy = historyImport.busy || historyDelete.busy || replacingHistory
  const close = () => {
    if (!historyDelete.busy) {
      historyImport.dismiss()
      closeSettings()
    }
  }
  const back = () => {
    if (settingsBack()) {
      return
    }
    close()
  }

  useLayoutEffect(() => {
    if (closing) {
      previousPageRef.current = page
      return
    }
    const from = previousPageRef.current
    if (from === page) {
      return
    }
    previousPageRef.current = page
    if (suppressNextPageTransition) {
      // 预测性返回提交时整页已经滑出，目标页直接出现，不再播一遍子页切换动画。
      suppressNextPageTransition = false
      setTransition(null)
      return
    }
    setTransition({ from, to: page })
    const timer = window.setTimeout(() => setTransition(null), 220)
    return () => window.clearTimeout(timer)
  }, [page, closing])

  // 预测性返回手势：原生把侧滑进度逐帧发过来，页面直接改 transform 让整页跟手，
  // 不经过 React 重渲染；松手取消回弹，提交则滑出后执行原本的返回逻辑。
  useEffect(() => {
    if (!isMobile) {
      return
    }
    const host = window as Window & {
      __dscBackStarted?: (edge: number) => void
      __dscBackProgress?: (progress: number) => void
      __dscBackCancel?: () => void
      __dscBackCommit?: () => boolean
    }
    let active = false
    let settling = false
    let edge = 0
    let target: SettingsPage | 'chat' | null = null
    let timer = 0
    let done = false

    const clearTimer = () => {
      if (timer) {
        window.clearTimeout(timer)
        timer = 0
      }
    }

    const started = (swipeEdge: number) => {
      clearTimer()
      active = false
      settling = false
      done = false
      const state = useSettingsDialog.getState()
      if (!state.open) {
        return
      }
      // 有 Modal / 菜单时返回键先关它，不预览设置页。
      const modals = [...document.querySelectorAll('[role="dialog"]')].filter(
        (element) => !String(element.className).includes('page-')
      )
      if (modals.length > 0 || document.querySelector('[role="menu"]')) {
        return
      }
      target = backTargetFor(state.page)
      edge = swipeEdge === 1 ? 1 : 0
      active = true
      const el = pageRef.current
      if (el) {
        // 入场动画 fill: both 会一直压住 inline transform，先关掉；取消后保持关闭，
        // 正常退场由 .pageClosing 的 !important 动画覆盖。
        el.style.animation = 'none'
        el.style.transition = 'none'
        el.style.transform = 'translate3d(0, 0, 0)'
      }
      setPreview({ target })
    }

    const progressed = (value: number) => {
      if (!active || settling) {
        return
      }
      const el = pageRef.current
      if (!el) {
        return
      }
      const progress = Math.min(1, Math.max(0, value))
      const sign = edge === 0 ? 1 : -1
      el.style.transition = 'none'
      el.style.transform = `translate3d(${sign * progress * 100}%, 0, 0)`
    }

    const finishCancel = () => {
      clearTimer()
      const el = pageRef.current
      if (el) {
        el.style.transition = ''
        el.style.transform = ''
      }
      setPreview(null)
      active = false
      settling = false
      target = null
    }

    const cancel = () => {
      if (!active) {
        return
      }
      active = false
      settling = true
      clearTimer()
      if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
        finishCancel()
        return
      }
      const el = pageRef.current
      if (el) {
        el.style.transition = 'transform 0.2s cubic-bezier(0.22, 1, 0.36, 1)'
        el.style.transform = 'translate3d(0, 0, 0)'
      }
      timer = window.setTimeout(finishCancel, 210)
    }

    const commit = (): boolean => {
      if (!active || settling || target === null) {
        return false
      }
      active = false
      settling = true
      done = false
      clearTimer()
      const currentTarget = target
      const sign = edge === 0 ? 1 : -1
      const el = pageRef.current
      const finish = () => {
        if (done) {
          return
        }
        done = true
        clearTimer()
        const node = pageRef.current
        if (currentTarget === 'chat') {
          skipNextCloseAnimation = true
          flushSync(() => {
            closeSettings()
            setPreview(null)
          })
          // 保持 translate3d(100%)，等 open=false 的 effect 直接卸载，避免闪回原位。
        } else {
          suppressNextPageTransition = true
          let moved = false
          flushSync(() => {
            moved = settingsBack()
            setPreview(null)
          })
          if (!moved) {
            suppressNextPageTransition = false
          }
          // 页面内容已经换成目标页，把位移清掉，位置正好和下层预览页重合。
          if (node) {
            node.style.transition = ''
            node.style.transform = ''
          }
        }
        target = null
        active = false
        settling = false
      }
      if (!el || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
        finish()
        return true
      }
      el.style.transition = 'transform 0.16s cubic-bezier(0.22, 1, 0.36, 1)'
      el.style.transform = `translate3d(${sign * 100}%, 0, 0)`
      const onEnd = (event: TransitionEvent) => {
        if (event.target === el && event.propertyName === 'transform') {
          el.removeEventListener('transitionend', onEnd)
          finish()
        }
      }
      el.addEventListener('transitionend', onEnd)
      timer = window.setTimeout(() => {
        el.removeEventListener('transitionend', onEnd)
        finish()
      }, 200)
      return true
    }

    host.__dscBackStarted = started
    host.__dscBackProgress = progressed
    host.__dscBackCancel = cancel
    host.__dscBackCommit = commit
    return () => {
      clearTimer()
      if (host.__dscBackStarted === started) {
        delete host.__dscBackStarted
      }
      if (host.__dscBackProgress === progressed) {
        delete host.__dscBackProgress
      }
      if (host.__dscBackCancel === cancel) {
        delete host.__dscBackCancel
      }
      if (host.__dscBackCommit === commit) {
        delete host.__dscBackCommit
      }
    }
  }, [isMobile])

  const dataPanel = (
    <>
      <ImportHistory historyImport={historyImport} disabled={historyBusy} />
      <ExportHistory disabled={historyBusy} />
      <SettingCell
        label={t('deleteAllSessions')}
        status={null}
        action={
          <Button
            variant="dangerOutlined"
            size="m"
            className={styles.cellButton}
            disabled={historyBusy}
            onClick={historyDelete.open}
          >
            {t('delete')}
          </Button>
        }
      />
    </>
  )

  const panel = (
    <>
      <div role="tablist" className={styles.navigation}>
        {sections.map((item) => (
          <button
            key={item.value}
            type="button"
            role="tab"
            aria-selected={section === item.value}
            className={clsx(styles.navItem, section === item.value && styles.navItemActive)}
            onClick={() => setSection(item.value)}
          >
            {item.icon}
            {t(item.label)}
          </button>
        ))}
      </div>
      <div role="tabpanel" className={styles.content}>
        {section === 'general' ? (
          <>
            <ThemeSetting />
            <LocaleSetting />
            <TtsVoiceSetting />
            <ThinkingBehaviorSetting />
          </>
        ) : section === 'providers' ? (
          <ProvidersPanel />
        ) : section === 'prompts' ? (
          <SystemPromptsPanel />
        ) : section === 'about' ? (
          <AboutPage />
        ) : (
          dataPanel
        )}
      </div>
    </>
  )

  const pageTitleFor = (target: SettingsPage) =>
    target === 'providers'
      ? t('settingsProvidersLabel')
      : target === 'prompts'
        ? t('settingsPromptsLabel')
        : target === 'about'
          ? t('settingsAboutTitle')
          : target === 'about-privacy'
            ? t('settingsAboutPrivacyTitle')
            : target === 'about-disclaimer'
              ? t('settingsAboutDisclaimerTitle')
              : target === 'font'
          ? t('settingsFontSize')
          : target === 'provider-edit'
            ? editId
              ? t('settingsProviderEditTitle')
              : t('settingsProviderAddTitle')
            : target === 'prompt-edit'
              ? editId
                ? t('settingsPromptEditTitle')
                : t('settingsPromptAddTitle')
              : t('settings')
  const pageTitle = pageTitleFor(page)

  const renderPage = (target: SettingsPage) => {
    if (target === 'providers') {
      return <ProvidersPanel />
    }
    if (target === 'prompts') {
      return <SystemPromptsPanel />
    }
    if (target === 'font') {
      return <FontScalePage />
    }
    if (target === 'about') {
      return <AboutPage />
    }
    if (target === 'about-privacy') {
      return <AboutPrivacyPage />
    }
    if (target === 'about-disclaimer') {
      return <AboutDisclaimerPage />
    }
    if (target === 'provider-edit') {
      return <ProviderEditorPage providerId={editId} />
    }
    if (target === 'prompt-edit') {
      return <PromptEditorPage promptId={editId} />
    }
    return <MobileSettingsHome dataSection={dataPanel} onNavigate={setSettingsPage} />
  }

  const goingBack =
    page === 'home' ||
    (transition !== null &&
      (transition.from === 'provider-edit' ||
        transition.from === 'prompt-edit' ||
        transition.from === 'about-privacy' ||
        transition.from === 'about-disclaimer'))

  // 桌面端弹窗默认只显示「分组列表」；编辑页与关于子页（隐私/免责）需要
  // 单独覆盖内容区并带返回按钮，否则点击只会改 store 里的 page，界面不动。
  const desktopSubpage =
    page === 'provider-edit' ||
    page === 'prompt-edit' ||
    page === 'about-privacy' ||
    page === 'about-disclaimer'

  return (
    <>
      {isMobile ? (
        <>
          {preview && preview.target !== 'chat' ? (
            <div className={styles.previewPage} aria-hidden="true">
              <div className={styles.pageHeader}>
                <IconButton
                  size="xl"
                  tone="primary"
                  icon={<IconArrowLeftOutline20 />}
                  aria-label={t('back')}
                  tabIndex={-1}
                  onClick={() => {}}
                />
                <div className={styles.pageTitle}>{pageTitleFor(preview.target)}</div>
                <div className={styles.pageHeaderSpacer} />
              </div>
              <div className={clsx(styles.dialogMain, styles.pageMain)}>
                <Subpage
                  page={preview.target}
                  scrollPositions={scrollPositions}
                  className={styles.previewBody}
                >
                  {renderPage(preview.target)}
                </Subpage>
              </div>
            </div>
          ) : null}
          <SettingsPage onClose={back} closing={closing} title={pageTitle} pageRef={pageRef}>
            <div className={styles.subpageStack}>
              {transition ? (
                <Subpage
                  key={`from-${transition.from}`}
                  page={transition.from}
                  scrollPositions={scrollPositions}
                  className={clsx(
                    styles.subpage,
                    styles.subpageExit,
                    goingBack && styles.subpageExitBack
                  )}
                  onAnimationEnd={(event) => {
                    if (event.target === event.currentTarget) {
                      setTransition(null)
                    }
                  }}
                >
                  {renderPage(transition.from)}
                </Subpage>
              ) : null}
              <Subpage
                key={`to-${page}`}
                page={page}
                scrollPositions={scrollPositions}
                className={clsx(
                  styles.subpage,
                  transition && (goingBack ? styles.subpageEnterBack : styles.subpageEnter)
                )}
              >
                {renderPage(page)}
              </Subpage>
            </div>
          </SettingsPage>
        </>
      ) : (
        <Modal
          title={desktopSubpage ? pageTitle : t('settings')}
          closable
          className={clsx(styles.dialog, closing && styles.dialogClosing)}
          mainClassName={styles.dialogMain}
          onClose={close}
        >
          {desktopSubpage ? (
            <div className={styles.desktopPage}>
              <button type="button" className={styles.desktopBack} onClick={back}>
                <IconArrowLeftOutline20 />
                {t('back')}
              </button>
              <div className={styles.desktopPageMain}>{renderPage(page)}</div>
            </div>
          ) : (
            panel
          )}
        </Modal>
      )}
      {historyImport.file ? <ImportConfirm historyImport={historyImport} /> : null}
      {historyDelete.opened ? <DeleteAllConfirm historyDelete={historyDelete} /> : null}
    </>
  )
}

/**
 * 设置子页滚动容器：切换页面时按 page 记住 / 恢复 scrollTop。
 * 之前每次切换都重新挂载 .subpage，导致滑到底部点「关于」或返回时页面跳回顶部。
 */
const Subpage = ({
  page,
  scrollPositions,
  className,
  children,
  onAnimationEnd,
}: {
  page: SettingsPage
  scrollPositions: { current: Map<SettingsPage, number> }
  className?: string
  children: ReactNode
  onAnimationEnd?: (event: AnimationEvent<HTMLDivElement>) => void
}) => {
  const ref = useRef<HTMLDivElement | null>(null)

  useLayoutEffect(() => {
    const el = ref.current
    const positions = scrollPositions.current
    if (!el) {
      return
    }
    const saved = positions.get(page)
    if (saved && saved > 0) {
      el.scrollTop = saved
    }
    return () => {
      // 卸载前再存一次，防止极快切换时最后一次滚动还没触发 onScroll。
      positions.set(page, el.scrollTop)
    }
  }, [page, scrollPositions])

  return (
    <div
      ref={ref}
      className={className}
      onScroll={(event) => {
        scrollPositions.current.set(page, event.currentTarget.scrollTop)
      }}
      onAnimationEnd={onAnimationEnd}
    >
      {children}
    </div>
  )
}

/** 移动端设置独立页：顶部返回 + 全屏内容，替代底部弹层。 */
const SettingsPage = ({
  onClose,
  closing,
  title,
  pageRef,
  children,
}: {
  onClose: () => void
  closing: boolean
  title: string
  pageRef?: { current: HTMLDivElement | null }
  children: ReactNode
}) => {
  const t = useTranslate()
  return (
    <div
      ref={pageRef}
      className={clsx(styles.page, closing && styles.pageClosing)}
      role="dialog"
      aria-modal="true"
      aria-label={title}
    >
      <div className={styles.pageHeader}>
        <IconButton
          size="xl"
          tone="primary"
          icon={<IconArrowLeftOutline20 />}
          aria-label={t('back')}
          onClick={onClose}
        />
        <div className={styles.pageTitle}>{title}</div>
        <div className={styles.pageHeaderSpacer} />
      </div>
      <div className={clsx(styles.dialogMain, styles.pageMain)}>{children}</div>
    </div>
  )
}

/** 移动端设置首页：按 DS App 的分组卡片排列，服务商/提示词进入二级页。 */
const MobileSettingsHome = ({
  dataSection,
  onNavigate,
}: {
  dataSection: ReactNode
  onNavigate: (page: 'providers' | 'prompts' | 'font' | 'about') => void
}) => {
  const t = useTranslate()
  const locale = useSettings((state) => state.locale)
  const themePreference = useSettings((state) => state.themePreference)
  const ttsVoice = useSettings((state) => state.ttsVoice)
  const fontScale = useSettings((state) => state.fontScale)
  const autoExpandThinking = useSettings((state) => state.autoExpandThinking)
  const autoCollapseThinking = useSettings((state) => state.autoCollapseThinking)
  const providers = useSettings((state) => state.providers)
  const activeProviderId = useSettings((state) => state.activeProviderId)
  const prompts = useSettings((state) => state.systemPrompts)
  const activePromptId = useSettings((state) => state.activeSystemPromptId)
  const activeProvider =
    providers.find((provider) => provider.id === activeProviderId) ?? providers[0]
  const activePrompt = prompts.find((prompt) => prompt.id === activePromptId) ?? prompts[0]
  const version = getAppVersion()
  const fontLabel =
    fontScale === 'system'
      ? t('settingsFontFollowSystem')
      : t(
          fontScaleOptions.find((option) => option.value === fontScale)?.label ??
            'settingsFontSizeStandard'
        )

  return (
    <>
      <SettingsGroup title={t('settingsGroupApp')}>
        <SettingsRow
          icon={<IconGlobeLanguageOutline14 />}
          label={t('settingsLocalePreference')}
          action={
            <Select
              ariaLabel={t('settingsLocalePreference')}
              className={styles.rowSelect}
              value={locale}
              options={[
                { value: 'zh-CN', label: t('settingsLocaleZhCN'), lang: 'zh-CN' },
                { value: 'en-US', label: t('settingsLocaleEnUS'), lang: 'en' },
              ]}
              onChange={setLocale}
            />
          }
        />
        <SettingsRow
          icon={<IconDarkOutline16 />}
          label={t('avatarMenuSettingsDialogThemeItemLabel')}
          action={
            <Select
              ariaLabel={t('avatarMenuSettingsDialogThemeItemLabel')}
              className={styles.rowSelect}
              value={themePreference}
              options={themeOptions.map((option) => ({
                value: option.value,
                label: t(option.label),
              }))}
              onChange={setThemePreference}
            />
          }
        />
        <SettingsRow
          icon={<IconFontOutline16 />}
          label={t('settingsFontSize')}
          value={fontLabel}
          onClick={() => onNavigate('font')}
        />
        <SettingsRow
          icon={<IconPromptOutline16 />}
          label={t('settingsPromptsLabel')}
          value={activePrompt?.name ?? t('settingsPromptBuiltin')}
          onClick={() => onNavigate('prompts')}
        />
        <SettingsRow
          icon={<IconLinkOutline16 />}
          label={t('settingsProvidersLabel')}
          value={activeProvider?.name ?? '—'}
          onClick={() => onNavigate('providers')}
        />
      </SettingsGroup>
      <SettingsGroup title={t('settingsGroupVoice')}>
        <SettingsRow
          icon={<IconSpeakerOutline16 />}
          label={t('settingsTtsVoice')}
          action={
            <Select
              ariaLabel={t('settingsTtsVoice')}
              className={styles.rowSelect}
              value={ttsVoice}
              options={[
                { value: 'stella', label: t('settingsTtsVoiceStella') },
                { value: 'tide', label: t('settingsTtsVoiceTide') },
              ]}
              onChange={setTtsVoice}
            />
          }
        />
      </SettingsGroup>
      <SettingsGroup title={t('settingsGroupPersonalization')}>
        <SettingsRow
          icon={<IconThinkOutline16 />}
          label={t('settingsAutoExpandThinking')}
          action={
            <Switch
              checked={autoExpandThinking}
              onChange={setAutoExpandThinking}
              ariaLabel={t('settingsAutoExpandThinking')}
            />
          }
        />
        <SettingsRow
          icon={<IconThinkOutline16 />}
          label={t('settingsAutoCollapseThinking')}
          action={
            <Switch
              checked={autoCollapseThinking}
              onChange={setAutoCollapseThinking}
              ariaLabel={t('settingsAutoCollapseThinking')}
            />
          }
        />
      </SettingsGroup>
      <SettingsGroup title={t('settingsGroupData')}>{dataSection}</SettingsGroup>
      <SettingsGroup title={t('settingsGroupAbout')}>
        <SettingsRow
          icon={<IconInfoOutline16 />}
          label={t('settingsAboutTitle')}
          value={version ? `v${version}` : undefined}
          onClick={() => onNavigate('about')}
        />
      </SettingsGroup>
    </>
  )
}

const SettingsGroup = ({ title, children }: { title: string; children: ReactNode }) => (
  <div className={styles.settingsGroup}>
    <div className={styles.settingsGroupTitle}>{title}</div>
    <div className={styles.settingsCard}>{children}</div>
  </div>
)

const SettingsRow = ({
  icon,
  label,
  value,
  action,
  onClick,
}: {
  icon: ReactNode
  label: string
  value?: string
  action?: ReactNode
  onClick?: () => void
}) => {
  const content = (
    <>
      <span className={styles.settingsRowIcon}>{icon}</span>
      <span className={styles.settingsRowLabel}>{label}</span>
      {action ? <span className={styles.settingsRowAction}>{action}</span> : null}
      {value !== undefined ? (
        <>
          <span className={styles.settingsRowValue}>{value}</span>
          <IconChevronRightOutline14 />
        </>
      ) : null}
    </>
  )
  return onClick ? (
    <button
      type="button"
      className={clsx(styles.settingsRow, styles.settingsRowButton)}
      onClick={onClick}
    >
      {content}
    </button>
  ) : (
    <div className={styles.settingsRow}>{content}</div>
  )
}

const FontScalePage = () => {
  const t = useTranslate()
  const fontScale = useSettings((state) => state.fontScale)
  const followSystem = fontScale === 'system'
  const currentScale = followSystem ? 'standard' : fontScale
  const index = Math.max(
    0,
    fontScaleOptions.findIndex((option) => option.value === currentScale)
  )
  const label = t(fontScaleOptions[index]?.label ?? 'settingsFontSizeStandard')
  return (
    <div className={styles.fontPage}>
      <div className={styles.fontPreview}>
        <div className={styles.fontBubble}>{t('settingsFontPreview')}</div>
        <p className={styles.fontSample}>{t('settingsFontSample1')}</p>
        <p className={styles.fontSample}>{t('settingsFontSample2')}</p>
      </div>
      <div className={styles.fontControls}>
        <div className={styles.fontFollowRow}>
          <span className={styles.fontFollowLabel}>{t('settingsFontFollowSystem')}</span>
          <Switch
            checked={followSystem}
            onChange={(checked) => setFontScale(checked ? 'system' : currentScale)}
            ariaLabel={t('settingsFontFollowSystem')}
          />
        </div>
        <div className={styles.fontSliderLabels}>
          <span className={styles.fontSmallA}>A</span>
          <span className={styles.fontScaleLabel}>{label}</span>
          <span className={styles.fontLargeA}>A</span>
        </div>
        <Slider
          value={index}
          max={fontScaleOptions.length - 1}
          onChange={(value) => setFontScale(fontScaleOptions[value]?.value ?? 'standard')}
          disabled={followSystem}
          ariaLabel={t('settingsFontSize')}
          valueText={label}
          ticks={fontScaleOptions.length}
        />
      </div>
    </div>
  )
}

const fontScaleOptions: { value: FontScale; label: TranslationKey }[] = [
  { value: 'xsmall', label: 'settingsFontSizeXsmall' },
  { value: 'small', label: 'settingsFontSizeSmall' },
  { value: 'standard', label: 'settingsFontSizeStandard' },
  { value: 'large', label: 'settingsFontSizeLarge' },
  { value: 'xlarge', label: 'settingsFontSizeXlarge' },
  { value: 'xxlarge', label: 'settingsFontSizeXxlarge' },
  { value: 'xxxlarge', label: 'settingsFontSizeXxxlarge' },
]

/** 删除确认保留在设置之上；失败可重试，成功只关闭确认弹窗。 */
const DeleteAllConfirm = ({
  historyDelete,
}: {
  historyDelete: ReturnType<typeof useHistoryDelete>
}) => {
  const t = useTranslate()
  return (
    <Modal
      title={t('deleteAllSessionsModalTitle')}
      className={styles.deleteConfirm}
      onClose={historyDelete.cancel}
      footer={
        <div className={styles.deleteActions} aria-busy={historyDelete.busy}>
          <Button
            variant="outlined"
            autoFocus
            disabled={historyDelete.busy}
            onClick={historyDelete.cancel}
          >
            {t('cancel')}
          </Button>
          <Button
            variant="danger"
            disabled={historyDelete.busy}
            onClick={() => void historyDelete.confirm()}
          >
            {t(historyDelete.busy ? 'historyDeleting' : 'deleteAllSessions')}
          </Button>
        </div>
      }
    >
      {t('deleteAllSessionsModalDescription')}
    </Modal>
  )
}

const useHistoryDelete = () => {
  const [opened, setOpened] = useState(false)
  const [busy, setBusy] = useState(false)
  const deleting = useRef(false)

  const confirm = async () => {
    if (deleting.current) {
      return
    }
    deleting.current = true
    setBusy(true)
    try {
      await clearHistory()
      setOpened(false)
      showToast({ key: 'historyDeleted' })
    } catch {
      showToast({ key: 'historyDeleteFailed', type: 'error' })
    } finally {
      deleting.current = false
      setBusy(false)
    }
  }

  return {
    opened,
    busy,
    open: () => setOpened(true),
    cancel: () => {
      if (!deleting.current) {
        setOpened(false)
      }
    },
    confirm,
  }
}

const LocaleSetting = () => {
  const t = useTranslate()
  const locale = useSettings((state) => state.locale)
  return (
    <SettingCell
      label={t('settingsLocalePreference')}
      status={null}
      action={
        <Select
          ariaLabel={t('settingsLocalePreference')}
          value={locale}
          options={[
            { value: 'zh-CN', label: t('settingsLocaleZhCN'), lang: 'zh-CN' },
            { value: 'en-US', label: t('settingsLocaleEnUS'), lang: 'en' },
          ]}
          onChange={setLocale}
        />
      }
    />
  )
}

/** 朗读音色：stella（海星，女声）/ tide（暗潮，男声） */
const TtsVoiceSetting = () => {
  const t = useTranslate()
  const ttsVoice = useSettings((state) => state.ttsVoice)
  return (
    <SettingCell
      label={t('settingsTtsVoice')}
      status={null}
      action={
        <Select
          ariaLabel={t('settingsTtsVoice')}
          value={ttsVoice}
          options={[
            { value: 'stella', label: t('settingsTtsVoiceStella') },
            { value: 'tide', label: t('settingsTtsVoiceTide') },
          ]}
          onChange={setTtsVoice}
        />
      }
    />
  )
}

/** 桌面端个性化：思考块自动展开/收起。 */
const ThinkingBehaviorSetting = () => {
  const t = useTranslate()
  const autoExpandThinking = useSettings((state) => state.autoExpandThinking)
  const autoCollapseThinking = useSettings((state) => state.autoCollapseThinking)
  return (
    <>
      <SettingCell
        label={t('settingsAutoExpandThinking')}
        description={t('settingsAutoExpandThinkingDescription')}
        status={null}
        action={
          <Switch
            checked={autoExpandThinking}
            onChange={setAutoExpandThinking}
            ariaLabel={t('settingsAutoExpandThinking')}
          />
        }
      />
      <SettingCell
        label={t('settingsAutoCollapseThinking')}
        description={t('settingsAutoCollapseThinkingDescription')}
        status={null}
        action={
          <Switch
            checked={autoCollapseThinking}
            onChange={setAutoCollapseThinking}
            ariaLabel={t('settingsAutoCollapseThinking')}
          />
        }
      />
    </>
  )
}

/** 追加导入的二次确认，叠在设置弹窗上 */
const ImportConfirm = ({
  historyImport,
}: {
  historyImport: ReturnType<typeof useHistoryImport>
}) => {
  const t = useTranslate()
  return (
    <Modal
      title={t('historyImportConfirmTitle')}
      className={styles.importConfirm}
      onClose={historyImport.cancel}
      footer={
        <>
          <Button variant="outlined" size="m" autoFocus onClick={historyImport.cancel}>
            {t('cancel')}
          </Button>
          <Button variant="primary" size="m" onClick={() => void historyImport.confirm()}>
            {t('historyImportConfirm')}
          </Button>
        </>
      }
    >
      <div className={styles.importConfirmText}>{t('historyImportConfirmDescription')}</div>
    </Modal>
  )
}

const themeOptions: { value: ThemePreference; label: TranslationKey; icon: ReactNode }[] = [
  {
    value: 'light',
    label: 'avatarMenuSettingsDialogThemeSelectLightOption',
    icon: <IconLightOutline16 />,
  },
  {
    value: 'dark',
    label: 'avatarMenuSettingsDialogThemeSelectDarkOption',
    icon: <IconDarkOutline16 />,
  },
  {
    value: 'system',
    label: 'avatarMenuSettingsDialogThemeSelectSystemOption',
    icon: <IconFollowsystemOutline16 />,
  },
]

/**
 * 主题项：标题下方浅色 / 深色 / 跟随系统三个选块。
 * 与下方语言选项连续排列。
 */
const ThemeSetting = () => {
  const t = useTranslate()
  const themePreference = useSettings((state) => state.themePreference)
  const label = t('avatarMenuSettingsDialogThemeItemLabel')
  return (
    <div className={styles.theme}>
      {label}
      <div role="radiogroup" aria-label={label} className={styles.themeOptions}>
        {themeOptions.map((option) => (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={themePreference === option.value}
            className={clsx(
              styles.themeOption,
              themePreference === option.value && styles.themeOptionSelected
            )}
            onClick={() => setThemePreference(option.value)}
          >
            {option.icon}
            {t(option.label)}
          </button>
        ))}
      </div>
    </div>
  )
}

/** `reason` 为失败原因的文案 key，展示时按当前语言翻译后填入 `message` 参数。 */
type Status = (TranslationMessage & { error?: boolean; reason?: TranslationKey }) | null

/** 导出失败附带原因：预期的错误用对应文案作原因，其他错误用错误信息。 */
const errorStatus = (key: TranslationKey, error: unknown): Status => ({
  key,
  ...(error instanceof BackupError
    ? { reason: error.key }
    : { params: { message: error instanceof Error ? error.message : String(error) } }),
  error: true,
})

const SettingCell = ({
  label,
  description,
  status,
  action,
  className,
}: {
  label: string
  description?: string
  status: Status
  action: ReactNode
  className?: string
}) => {
  const t = useTranslate()
  return (
    <div className={clsx(styles.cell, styles.row, className)}>
      <div className={styles.text}>
        <div className={styles.label}>{label}</div>
        {status || description ? (
          <div className={clsx(styles.description, status?.error && styles.error)}>
            {status
              ? t(status.key, status.reason ? { message: t(status.reason) } : status.params)
              : description}
          </div>
        ) : null}
      </div>
      {action}
    </div>
  )
}

/** 选文件后先确认追加；确认后才检查文件并执行导入，任何错误都提示导入失败。 */
const useHistoryImport = () => {
  const [file, setFile] = useState<File | null>(null)
  const [progress, setProgress] = useState<{ processed: number; total?: number } | null>(null)
  const [status, setStatus] = useState<Status>(null)
  const importing = useRef(false)

  const confirm = async () => {
    if (!file || importing.current) {
      return
    }
    importing.current = true
    setFile(null)
    setProgress({ processed: 0 })
    setStatus(null)
    try {
      const count = await importHistory(file, (processed, total) =>
        setProgress({ processed, total })
      )
      setStatus({ key: count === 1 ? 'historyImportedOne' : 'historyImported', params: { count } })
    } catch (error) {
      setStatus(errorStatus('historyImportFailed', error))
    } finally {
      importing.current = false
      setProgress(null)
    }
  }

  return {
    file,
    busy: progress !== null,
    progress,
    status,
    select: setFile,
    cancel: () => setFile(null),
    dismiss: () => {
      setFile(null)
      setStatus(null)
    },
    confirm,
  }
}

/** 导入 = 追加：把选中文件中的会话并入本地，已有会话与附件保留。 */
const ImportHistory = ({
  historyImport,
  disabled,
}: {
  historyImport: ReturnType<typeof useHistoryImport>
  disabled: boolean
}) => {
  const t = useTranslate()
  const inputRef = useRef<HTMLInputElement>(null)
  const { progress } = historyImport

  return (
    <SettingCell
      className={progress ? styles.importing : undefined}
      label={t('historyImport')}
      description={t('historyImportDescription')}
      status={historyImport.status}
      action={
        <>
          <Button
            variant="outlined"
            size="m"
            className={clsx(styles.cellButton, styles.uploadButton)}
            aria-busy={historyImport.busy}
            aria-label={historyImport.busy ? t('historyImport') : undefined}
            disabled={disabled}
            onClick={() => inputRef.current?.click()}
          >
            {progress ? (
              <IconLoadingOutline16 />
            ) : (
              <>
                <IconUploadOutline14 />
                {t('upload')}
              </>
            )}
          </Button>
          <input
            ref={inputRef}
            type="file"
            accept=".zip,application/zip,application/x-zip-compressed"
            hidden
            onChange={(event) => {
              const file = event.target.files?.[0]
              event.target.value = ''
              if (file) {
                historyImport.select(file)
              }
            }}
          />
          {progress?.total !== undefined && (
            <div className={styles.importProgress}>
              <div
                className={styles.importTrack}
                role="progressbar"
                aria-label={t('historyImport')}
                aria-valuemin={0}
                aria-valuemax={progress.total}
                aria-valuenow={progress.processed}
              >
                <span
                  style={{
                    width: `${progress.total ? (progress.processed / progress.total) * 100 : 0}%`,
                  }}
                />
              </div>
              <span>
                {progress.processed} / {progress.total}
              </span>
            </div>
          )}
        </>
      }
    />
  )
}

/** 将全部会话及图片导出为 ZIP 文件并下载（Android 壳写入系统下载目录） */
const ExportHistory = ({ disabled }: { disabled: boolean }) => {
  const t = useTranslate()
  const empty = useChatStore((state) => state.sessions.length === 0)
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState<Status>(null)

  const onExport = async () => {
    setBusy(true)
    setStatus(null)
    try {
      const { name, blob } = await exportHistory()
      const saved = await saveFile(name, blob)
      if (saved) {
        setStatus({ key: 'historyExportSavedTo', params: { name: saved } })
      }
    } catch (error) {
      setStatus(errorStatus('historyExportFailed', error))
    } finally {
      setBusy(false)
    }
  }

  return (
    <SettingCell
      label={t('exportAllLabel')}
      description={t('historyExportDescription')}
      status={status}
      action={
        <Button
          variant="outlined"
          size="m"
          className={styles.cellButton}
          disabled={disabled || busy || empty}
          onClick={() => void onExport()}
        >
          <IconDownloadOutline16 />
          {t('exportAllDownload')}
        </Button>
      }
    />
  )
}
