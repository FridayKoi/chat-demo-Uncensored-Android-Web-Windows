import { memo, useEffect, type ReactNode } from 'react'
import { useTranslate } from '../i18n/index.js'
import { FONT_SCALE_FACTOR, useSettings } from '../services/settings.js'
import { useIsMobile } from './viewport.js'
import {
  bindChatPersistence,
  initChat,
  newChat,
  retrySaveSessions,
  selectSession,
  stopReply,
  useChatStore,
} from '../services/chat/store.js'
import { SearchPanel } from '../components/search/SearchPanel.js'
import { closeSearchPanel, useSearchPanel } from '../components/search/searchPanelState.js'
import { SessionView } from '../components/session/SessionView.js'
import { MobileHeader } from '../components/session/MobileHeader.js'
import { SessionPromptPicker } from '../components/session/SessionPromptPicker.js'
import { Welcome } from '../components/session/Welcome.js'
import {
  closeSettings,
  settingsBack,
  useSettingsDialog,
} from '../components/settings/settingsDialogState.js'
import { SettingsDialog } from '../components/settings/SettingsDialog.js'
import { UsageDialog } from '../components/messages/UsageDialog.js'
import { ModelPicker } from '../components/chatInput/ModelPicker.js'
import { closeMessageSearch, useMessageSearch } from '../components/messages/messageSearchState.js'
import { Toast } from '../components/base/Toast.js'
import { showToast } from '../components/base/toastState.js'
import { onUploadNotice } from '../services/attachments.js'
import { Button } from '../components/base/Button.js'
import { stopReadAloud } from '../services/speech/readAloud.js'
import { CollapsedSider } from '../components/sider/CollapsedSider.js'
import { closeMobileSider, useMobileSider } from '../components/sider/mobileSiderState.js'
import { handleSiderSelectionBack } from '../components/sider/siderSelectionBack.js'
import { MobileSider, Sider } from '../components/sider/Sider.js'
import { ArchivedChatsPage } from '../components/sider/ArchivedChatsPage.js'
import { closeArchivePage, useArchivePage } from '../components/sider/archivePageState.js'
import { useEdgeSwipe } from '../components/sider/useEdgeSwipe.js'
import styles from './App.module.css'

export const App = () => {
  const t = useTranslate()
  const isMobile = useIsMobile()
  const locale = useSettings((state) => state.locale)
  const fontScale = useSettings((state) => state.fontScale)
  // 移动端侧边栏以独立抽屉管理开合状态
  const siderCollapsed = useSettings((state) => state.siderCollapsed) && !isMobile
  const ready = useChatStore((state) => state.ready)
  const initError = useChatStore((state) => state.initError)
  const saveError = useChatStore((state) => Object.values(state.sessionSaveErrors).some(Boolean))
  const importingHistory = useChatStore((state) => state.importingHistory)
  const session = useChatStore((state) =>
    state.activeId !== null && Object.hasOwn(state.sessionCache, state.activeId)
      ? state.sessionCache[state.activeId]
      : undefined
  )
  const sessionLoadError = useChatStore((state) =>
    state.activeId === null ? false : state.sessionLoadErrors[state.activeId] === true
  )
  const streaming = useChatStore((state) =>
    state.activeId === null ? false : Object.hasOwn(state.streaming, state.activeId)
  )
  const activeId = useChatStore((state) => state.activeId)
  const settingsOpen = useSettingsDialog((state) => state.open)
  const settingsPage = useSettingsDialog((state) => state.page)
  // 冷启动没有活动会话时，直接显示欢迎页；不必为“读取会话列表”闪一帧“正在加载对话”。
  const loadingView =
    (!ready && initError) || (activeId !== null && !session)

  // 移动端从左边缘向右滑打开侧栏
  useEdgeSwipe(isMobile)

  // 预测性返回：告诉 Android 壳当前返回是否有页面级预览（设置页/设置二级页）。
  const backPreviewMode =
    isMobile && settingsOpen
      ? settingsPage === 'home'
        ? 'settings-close'
        : 'settings-page'
      : 'none'
  useEffect(() => {
    const bridge = (
      window as Window & { DSChatNative?: { setBackPreview?: (mode: string) => void } }
    ).DSChatNative
    bridge?.setBackPreview?.(backPreviewMode)
  }, [backPreviewMode])

  // Android 返回键先交给页面逐层收起，页面返回 false 才交给 WebView 历史/退出。
  useEffect(() => {
    const handleBack = () => {
      const modals = [...document.querySelectorAll('[role="dialog"]')].filter(
        (element) => !String(element.className).includes('page-')
      )
      if (modals.length > 0) {
        // Modal 会监听 document 的 Escape；这里只关最上层，不动下面的设置页/侧栏。
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
        return true
      }
      // 会话长按/三点菜单是 portal，不是 Modal；返回键先关菜单，抽屉保持打开
      if (document.querySelector('[role="menu"]')) {
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
        return true
      }
      if (useArchivePage.getState().open) {
        closeArchivePage()
        return true
      }
      if (useSettingsDialog.getState().open) {
        if (settingsBack()) {
          return true
        }
        closeSettings()
        return true
      }
      // 多选优先于抽屉：返回键先收起多选，抽屉保持打开
      if (handleSiderSelectionBack()) {
        return true
      }
      if (useMobileSider.getState().open) {
        closeMobileSider()
        return true
      }
      if (useMessageSearch.getState().open) {
        closeMessageSearch()
        return true
      }
      if (useSearchPanel.getState().entry !== null) {
        closeSearchPanel()
        return true
      }
      const chat = useChatStore.getState()
      if (chat.activeId !== null && !chat.importingHistory) {
        if (Object.hasOwn(chat.streaming, chat.activeId)) {
          stopReply(chat.activeId)
        }
        newChat()
        return true
      }
      return false
    }
    const host = window as Window & { __dshHandleBack?: () => boolean }
    host.__dshHandleBack = handleBack
    return () => {
      if (host.__dshHandleBack === handleBack) {
        delete host.__dshHandleBack
      }
    }
  }, [])

  // 键盘偏移由原生 insets 动画逐帧下发；页面只做 transform，不重排整页。
  useEffect(() => {
    const root = document.documentElement
    const host = window as Window & { __dscImeOffset?: (px: number) => void }
    const zoom = FONT_SCALE_FACTOR[fontScale]
    const applyOffset = (px: number) => {
      root.style.setProperty('--ime-offset', `${Math.max(0, px) / zoom}px`)
    }
    host.__dscImeOffset = applyOffset
    return () => {
      if (host.__dscImeOffset === applyOffset) {
        delete host.__dscImeOffset
      }
      root.style.removeProperty('--ime-offset')
    }
  }, [fontScale])

  // 聊天输入用 overlay + 页面 transform；设置/搜索等表单交给系统 adjustPan。
  useEffect(() => {
    const host = window as Window & {
      DSChatNative?: { setImeMode?: (chat: boolean) => void }
    }
    const applyMode = (target: EventTarget | null) => {
      const input =
        target instanceof Element
          ? target.closest('input, textarea, [contenteditable="true"]')
          : null
      if (!input) {
        return
      }
      host.DSChatNative?.setImeMode?.(Boolean(input.closest('[data-chat-input]')))
    }
    const onPointerDown = (event: PointerEvent) => applyMode(event.target)
    const onFocusIn = (event: FocusEvent) => applyMode(event.target)
    document.addEventListener('pointerdown', onPointerDown, true)
    document.addEventListener('focusin', onFocusIn)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true)
      document.removeEventListener('focusin', onFocusIn)
    }
  }, [])

  useEffect(() => {
    document.documentElement.lang = locale
  }, [locale])

  /*
   * 固定底部安全区：键盘弹出时 Android 会把 env(safe-area-inset-bottom) 从手势条高度
   * 变成 0。如果直接用它做输入框 padding，键盘打开会先让输入框向下跳 20px 再被顶起，
   * 看起来就是“弹一下”。这里在键盘收起时量一次，之后用 --safe-bottom 这个常量。
   */
  useEffect(() => {
    const probe = document.createElement('div')
    probe.setAttribute('aria-hidden', 'true')
    probe.style.cssText =
      'position:fixed;left:0;bottom:0;width:0;height:0;visibility:hidden;pointer-events:none;' +
      'padding-bottom:env(safe-area-inset-bottom)'
    document.body.appendChild(probe)
    let applied = false
    let timer = 0
    let lastBottom = -1
    let lastHeight = -1
    const update = () => {
      // 移动端键盘打开期间不重新量；否则会读到正在动画的 0 值，把常量改小。
      if (
        applied &&
        isMobile &&
        document.activeElement?.matches('textarea, input:not([type="file"])')
      ) {
        return
      }
      const bottom = Number.parseFloat(getComputedStyle(probe).paddingBottom) || 0
      // 图片按“键盘收起时的整屏高度”计算，避免键盘弹出时历史图片跟着缩小、撑动布局。
      const height = window.innerHeight / FONT_SCALE_FACTOR[fontScale]
      // 值没变就不要重写 CSS 变量：写它会触发整页使用该变量的元素重新计算样式。
      if (bottom !== lastBottom) {
        document.documentElement.style.setProperty('--safe-bottom', `${bottom}px`)
        lastBottom = bottom
      }
      if (height !== lastHeight) {
        document.documentElement.style.setProperty('--app-screen-height', `${height}px`)
        lastHeight = height
      }
      applied = true
    }
    // resize 可能是键盘动画的一帧；等视口稳定后再量，收键盘时不会把 20px 短暂改成 0。
    const schedule = () => {
      window.clearTimeout(timer)
      timer = window.setTimeout(update, 400)
    }
    update()
    window.addEventListener('resize', schedule)
    window.addEventListener('orientationchange', schedule)
    return () => {
      window.clearTimeout(timer)
      window.removeEventListener('resize', schedule)
      window.removeEventListener('orientationchange', schedule)
      probe.remove()
    }
  }, [fontScale, isMobile])

  // 字体大小：用 CSS zoom 缩放整页；WebView/Chromium 支持，portal 弹层也会一起缩放。
  // 默认档位不写 zoom（即使值为 1 也可能让 WebView 走缩放缓存的绘制路径）。
  useEffect(() => {
    const factor = FONT_SCALE_FACTOR[fontScale]
    // CSS 里计算“视觉尺寸”时用：zoom 会让 px/vw 与最终屏幕像素不同步。
    document.documentElement.style.setProperty('--ui-zoom', String(factor))
    if (factor === 1) {
      document.documentElement.style.removeProperty('zoom')
    } else {
      document.documentElement.style.setProperty('zoom', String(factor))
    }
  }, [fontScale])

  // 文件数、存储空间达到上限时，附件上只显示「上传失败」，原因用 toast 说明
  useEffect(() => onUploadNotice(showToast), [])
  useEffect(bindChatPersistence, [])

  // 搜索结果面板只属于当前会话
  useEffect(closeSearchPanel, [activeId])
  // 会话内搜索也只属于当前会话
  useEffect(closeMessageSearch, [activeId])
  // 切换会话时停止朗读
  useEffect(stopReadAloud, [activeId])
  // 移动端选中会话、切换布局后收起抽屉
  useEffect(closeMobileSider, [activeId, isMobile])

  useEffect(() => {
    void initChat()
    // 没有 API Key 时不再自动打开设置页，欢迎页会显示配置提示；
    // 发送、上传、语音等真正需要 Key 的操作仍会调用 ensureApiKey 打开设置。
  }, [])

  const mainContent = (
    <>
      {saveError ? (
        <div className={styles.saveError} role="alert">
          <span>{t('sessionSaveFailed')}</span>
          <Button
            variant="outlined"
            size="s"
            disabled={importingHistory}
            onClick={retrySaveSessions}
          >
            {t('retry')}
          </Button>
        </div>
      ) : null}
      <div className={styles.content}>
        {siderCollapsed ? <CollapsedSider /> : null}
        {loadingView ? (
          <div className={styles.loadingView}>
            {isMobile ? <MobileHeader /> : null}
            <div className={styles.loadingState} role="status" aria-live="polite">
              <span>
                {(initError || sessionLoadError)
                  ? t(!ready ? 'sessionListLoadFailed' : 'sessionLoadFailed')
                  : t('sessionLoading')}
              </span>
              {(initError || sessionLoadError) ? (
                <Button
                  variant="outlined"
                  size="m"
                  onClick={() => {
                    if (!ready) {
                      void initChat()
                    } else if (activeId !== null) {
                      selectSession(activeId)
                    }
                  }}
                >
                  {t('retry')}
                </Button>
              ) : null}
            </div>
          </div>
        ) : session ? (
          <SessionView session={session} streaming={streaming} siderCollapsed={siderCollapsed} />
        ) : (
          <Welcome />
        )}
      </div>
    </>
  )

  return (
    <>
      <div className={styles.frame}>
        {isMobile ? <MobileSider /> : siderCollapsed ? null : <Sider />}
        {isMobile ? (
          <MobileMain>{mainContent}</MobileMain>
        ) : (
          <main className={styles.main}>{mainContent}</main>
        )}
        <SearchPanel />
      </div>
      <ArchivedChatsPage />
      <SettingsDialog />
      <SessionPromptPicker />
      <UsageDialog />
      <ModelPicker />
      <Toast />
    </>
  )
}

/**
 * 移动端主区域：拖动手势的连续进度只驱动这一层，
 * 避免每一帧用 React 重渲染整棵消息树（长会话里这是侧滑卡顿的主因）。
 */
const MobileMain = memo(function MobileMain({ children }: { children: ReactNode }) {
  const progress = useMobileSider((state) => state.progress)
  const dragging = useMobileSider((state) => state.dragging)
  // 与 Sider.module.css 的移动端抽屉宽度保持一致：官方约 79vw，右侧留一条聊天预览。
  const width = Math.min(360, Math.round(window.innerWidth * 0.79))
  return (
    <main
      className={styles.main}
      style={{
        transform: `translateX(${progress * width}px) scale(${1 - 0.04 * progress})`,
        borderRadius: `${progress * 40}px`,
        boxShadow: `-10px 0 28px rgba(0, 0, 0, ${0.12 * progress})`,
        transition: dragging ? 'none' : undefined,
        overflow: progress > 0 ? 'hidden' : undefined,
        zIndex: progress > 0 ? 2 : undefined,
      }}
    >
      {children}
      {/* 洗色和点按关闭都在这张卡片上；抽屉在卡片下层，圆角缺口才能露出侧栏底色。 */}
      <div
        className={styles.mainWash}
        style={{ opacity: progress, pointerEvents: progress > 0 ? 'auto' : 'none' }}
        onClick={progress > 0 ? closeMobileSider : undefined}
        aria-hidden
      />
    </main>
  )
})
