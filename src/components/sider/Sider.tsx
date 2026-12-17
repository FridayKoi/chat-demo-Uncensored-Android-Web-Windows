import clsx from 'clsx'
import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from 'react'
import { useTranslate } from '../../i18n/index.js'
import {
  IconArchiveOutline16,
  IconPanelLeftOutline16,
  IconSettingsOutline16,
  NewChatIcon,
} from '../base/icons.js'
import { setSiderCollapsed } from '../../services/settings.js'
import { groupSessions } from '../../services/chat/sessionGroups.js'
import { newChat, removeSession, useChatStore } from '../../services/chat/store.js'
import type { SessionSummary } from '../../services/chat/types.js'
import { Button } from '../base/Button.js'
import { IconButton } from '../base/IconButton.js'
import { Modal } from '../base/Modal.js'
import { showToast } from '../base/toastState.js'
import { openSettings } from '../settings/settingsDialogState.js'
import { closeMobileSider, useMobileSider } from './mobileSiderState.js'
import { haptic } from '../../services/haptics.js'
import { registerSiderSelectionBack } from './siderSelectionBack.js'
import { openArchivePage } from './archivePageState.js'
import { SessionItem } from './SessionItem.js'
import styles from './Sider.module.css'

/** 圆圈上的拖选状态：固定本次手势是选中还是取消，滑过条目时不再来回翻转 */
type PaintState = {
  select: boolean
  pointerId: number
  lastId: string
  x: number
  y: number
  scrollDir: number
  frame: number
  onMove: (event: PointerEvent) => void
  onEnd: (event: PointerEvent) => void
}

/** 展开的侧边栏：名称与收起按钮、开启新对话、置顶 + 按时间分组的会话列表、底部设置；移动端放在抽屉里，收起按钮关闭抽屉 */
export const Sider = memo(function Sider({ mobile = false }: { mobile?: boolean }) {
  const t = useTranslate()
  const sessions = useChatStore((state) => state.sessions)
  const activeId = useChatStore((state) => state.activeId)
  const [now, setNow] = useState(Date.now)
  const mainSessions = useMemo(
    () => sessions.filter((session) => session.archived !== true),
    [sessions]
  )
  const archivedSessions = useMemo(
    () =>
      sessions
        .filter((session) => session.archived === true)
        .sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0)),
    [sessions]
  )
  const pinnedSessions = useMemo(
    () => mainSessions.filter((session) => session.pinned),
    [mainSessions]
  )
  const groups = useMemo(
    () =>
      groupSessions(
        mainSessions.filter((session) => !session.pinned),
        now,
        t
      ),
    [mainSessions, now, t]
  )
  const [deleting, setDeleting] = useState<SessionSummary | null>(null)
  const [deletePending, setDeletePending] = useState(false)
  // 多选模式：点击条目切换选中，底部操作栏支持全选与批量删除
  const [selecting, setSelecting] = useState(false)
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set())
  const [batchConfirming, setBatchConfirming] = useState(false)
  const [batchPending, setBatchPending] = useState(false)
  const listRef = useRef<HTMLDivElement>(null)
  const paintRef = useRef<PaintState | null>(null)

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>
    const refresh = () => {
      clearTimeout(timer)
      const time = Date.now()
      setNow(time)
      const midnight = new Date(time).setHours(24, 0, 0, 0)
      timer = setTimeout(refresh, midnight - time)
    }
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        refresh()
      }
    }
    refresh()
    document.addEventListener('visibilitychange', onVisibilityChange)
    window.addEventListener('focus', refresh)
    return () => {
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', onVisibilityChange)
      window.removeEventListener('focus', refresh)
    }
  }, [])

  const paintItem = useCallback((id: string, select: boolean) => {
    setSelected((previous) => {
      if (previous.has(id) === select) {
        return previous
      }
      const next = new Set(previous)
      if (select) {
        next.add(id)
      } else {
        next.delete(id)
      }
      return next
    })
  }, [])

  const stopPaint = useCallback(() => {
    const paint = paintRef.current
    if (!paint) {
      return
    }
    paintRef.current = null
    cancelAnimationFrame(paint.frame)
    window.removeEventListener('pointermove', paint.onMove)
    window.removeEventListener('pointerup', paint.onEnd)
    window.removeEventListener('pointercancel', paint.onEnd)
  }, [])

  const exitSelecting = useCallback(() => {
    stopPaint()
    setSelecting(false)
    setSelected(new Set())
  }, [stopPaint])

  // 拖选期间离开页面时清掉全局监听
  useEffect(() => () => stopPaint(), [stopPaint])

  // 多选时 Android 返回键先收起多选，抽屉保持打开
  useEffect(() => {
    if (!selecting) {
      return
    }
    registerSiderSelectionBack(() => {
      exitSelecting()
      return true
    })
    return () => registerSiderSelectionBack(null)
  }, [exitSelecting, selecting])

  const toggleSelect = (id: string) => {
    setSelected((previous) => {
      const next = new Set(previous)
      if (next.has(id)) {
        next.delete(id)
      } else {
        next.add(id)
      }
      return next
    })
  }

  const selectableIds = mainSessions.map((session) => session.id)
  const allSelected = selectableIds.length > 0 && selected.size === selectableIds.length

  const toggleAll = () => {
    setSelected(allSelected ? new Set() : new Set(selectableIds))
  }

  const batchDelete = async () => {
    if (batchPending || selected.size === 0) {
      return
    }
    setBatchPending(true)
    let deleted = 0
    let failed = 0
    try {
      for (const id of selected) {
        if (await removeSession(id)) {
          deleted += 1
        } else {
          failed += 1
        }
      }
    } finally {
      setBatchPending(false)
      setBatchConfirming(false)
      exitSelecting()
    }
    if (deleted > 0) {
      showToast({ key: 'sessionsDeleted', params: { count: deleted } })
    }
    if (failed > 0) {
      showToast({ key: 'sessionDeleteFailed', type: 'error' })
    }
  }

  /** 只认会话条目；滑过分组标题、空白处不改变选择 */
  function paintAtPointer(paint: PaintState) {
    const element = document.elementFromPoint(paint.x, paint.y)
    const item =
      element instanceof Element ? element.closest<HTMLElement>('[data-session-id]') : null
    const id = item?.dataset.sessionId
    if (!id || id === paint.lastId) {
      return
    }
    paint.lastId = id
    paintItem(id, paint.select)
  }

  /** 拖到列表上下边缘时自动滚动，手指停住也能继续选 */
  function scrollPaintStep() {
    const paint = paintRef.current
    const list = listRef.current
    if (!paint || !list || paint.scrollDir === 0) {
      if (paint) {
        paint.frame = 0
      }
      return
    }
    list.scrollTop += paint.scrollDir * 10
    paintAtPointer(paint)
    paint.frame = requestAnimationFrame(scrollPaintStep)
  }

  function handlePaintMove(event: PointerEvent) {
    const paint = paintRef.current
    if (!paint || event.pointerId !== paint.pointerId) {
      return
    }
    paint.x = event.clientX
    paint.y = event.clientY
    paintAtPointer(paint)
    const list = listRef.current
    if (!list) {
      return
    }
    const rect = list.getBoundingClientRect()
    const edge = 56
    paint.scrollDir =
      event.clientY < rect.top + edge ? -1 : event.clientY > rect.bottom - edge ? 1 : 0
    if (paint.scrollDir !== 0 && paint.frame === 0) {
      paint.frame = requestAnimationFrame(scrollPaintStep)
    }
  }

  function handlePaintEnd(event: PointerEvent) {
    const paint = paintRef.current
    if (!paint || event.pointerId !== paint.pointerId) {
      return
    }
    stopPaint()
  }

  const onListPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!selecting || event.button !== 0) {
      return
    }
    const target = event.target
    const check = target instanceof Element ? target.closest('[data-select-check]') : null
    if (!check) {
      return
    }
    const item = check.closest<HTMLElement>('[data-session-id]')
    const id = item?.dataset.sessionId
    if (!id) {
      return
    }
    // 首次按下的条目决定本次手势是“选中”还是“取消”，之后滑过的条目按同一方向处理
    const select = !selected.has(id)
    const paint: PaintState = {
      select,
      pointerId: event.pointerId,
      lastId: id,
      x: event.clientX,
      y: event.clientY,
      scrollDir: 0,
      frame: 0,
      onMove: handlePaintMove,
      onEnd: handlePaintEnd,
    }
    event.preventDefault()
    event.stopPropagation()
    paintRef.current = paint
    paintItem(id, select)
    try {
      check.setPointerCapture(event.pointerId)
    } catch {
      // pointer 已释放时个别 WebView 会抛错，退化为普通拖动
    }
    window.addEventListener('pointermove', handlePaintMove)
    window.addEventListener('pointerup', handlePaintEnd)
    window.addEventListener('pointercancel', handlePaintEnd)
  }

  const renderItem = (session: SessionSummary) => (
    <SessionItem
      key={session.id}
      session={session}
      active={session.id === activeId}
      selecting={selecting}
      selected={selected.has(session.id)}
      onToggleSelect={toggleSelect}
      onSelectMode={() => setSelecting(true)}
      onDelete={() => setDeleting(session)}
    />
  )

  return (
    <div className={clsx(styles.sider, mobile && styles.mobile)}>
      <div className={styles.top}>
        <div className={styles.appName}>{t('appName')}</div>
        <IconButton
          size="m"
          icon={<IconPanelLeftOutline16 />}
          tooltip={t('collapseSiderbarButton')}
          tooltipPlacement="bottom"
          onClick={() => (mobile ? closeMobileSider() : setSiderCollapsed(true))}
        />
      </div>
      <button
        type="button"
        className={styles.newChat}
        onClick={() => {
          haptic('confirm')
          newChat()
          closeMobileSider()
        }}
      >
        <span className={styles.newChatIcon}>
          <NewChatIcon />
        </span>
        {t('newChat')}
      </button>
      <div className={styles.listWrap}>
        <div ref={listRef} className={styles.list} onPointerDown={onListPointerDown}>
          {pinnedSessions.length > 0 ? (
            <div className={styles.section}>
              <div className={styles.sectionHeader}>{t('sessionGroupPinned')}</div>
              {pinnedSessions.map(renderItem)}
            </div>
          ) : null}
          {groups.map((group) => (
            <div key={group.key} className={styles.section}>
              <div className={styles.sectionHeader}>{group.label}</div>
              {group.sessions.map(renderItem)}
            </div>
          ))}
        </div>
      </div>
      {selecting ? (
        <div className={styles.multiBar}>
          <button type="button" className={styles.multiButton} onClick={toggleAll}>
            {t(allSelected ? 'multiSelectUnselectAll' : 'multiSelectSelectAll')}
          </button>
          <span className={styles.multiCount}>
            {t('multiSelectSelected', { count: selected.size })}
          </span>
          <Button
            variant="danger"
            size="s"
            disabled={selected.size === 0 || batchPending}
            onClick={() => {
              haptic('confirm')
              setBatchConfirming(true)
            }}
          >
            {t('delete')}
          </Button>
          <Button variant="outlined" size="s" disabled={batchPending} onClick={exitSelecting}>
            {t('multiSelectDone')}
          </Button>
        </div>
      ) : (
        <div className={styles.bottom}>
          {archivedSessions.length > 0 ? (
            <button
              type="button"
              className={styles.settings}
              onClick={() => {
                haptic()
                // 抽屉保持打开：归档页退出后仍停在侧栏，而不是回到会话/欢迎页。
                openArchivePage()
              }}
            >
              <span className={styles.settingsIcon}>
                <IconArchiveOutline16 />
              </span>
              <span className={styles.settingsLabel}>{t('archivedChats')}</span>
            </button>
          ) : null}
          <button
            type="button"
            className={styles.settings}
            onClick={() => {
              haptic()
              openSettings('general')
            }}
          >
            <span className={styles.settingsIcon}>
              <IconSettingsOutline16 />
            </span>
            <span className={styles.settingsLabel}>{t('settings')}</span>
          </button>
        </div>
      )}
      {deleting ? (
        <Modal
          title={t('deleteSessionModalContentTitle')}
          onClose={() => {
            if (!deletePending) {
              setDeleting(null)
            }
          }}
          footer={
            <>
              <Button variant="outlined" disabled={deletePending} onClick={() => setDeleting(null)}>
                {t('cancel')}
              </Button>
              <Button
                variant="danger"
                disabled={deletePending}
                onClick={async () => {
                  setDeletePending(true)
                  try {
                    if (await removeSession(deleting.id)) {
                      setDeleting(null)
                    } else {
                      showToast({ key: 'sessionDeleteFailed', type: 'error' })
                    }
                  } finally {
                    setDeletePending(false)
                  }
                }}
              >
                {t('delete')}
              </Button>
            </>
          }
        >
          {t('deleteSessionWithFilesDescription')}
        </Modal>
      ) : null}
      {batchConfirming ? (
        <Modal
          title={t('deleteSessionModalContentTitle')}
          onClose={() => {
            if (!batchPending) {
              setBatchConfirming(false)
            }
          }}
          footer={
            <>
              <Button
                variant="outlined"
                disabled={batchPending}
                onClick={() => setBatchConfirming(false)}
              >
                {t('cancel')}
              </Button>
              <Button variant="danger" disabled={batchPending} onClick={() => void batchDelete()}>
                {t('delete')}
              </Button>
            </>
          }
        >
          <div className={styles.multiConfirm}>
            {t('multiSelectSelected', { count: selected.size })}
            <br />
            {t('deleteSessionWithFilesDescription')}
          </div>
        </Modal>
      ) : null}
    </div>
  )
})

/** 移动端抽屉：progress 跟随手指；对话卡片在上层，抽屉从下层露出。 */
export const MobileSider = () => {
  const dragging = useMobileSider((state) => state.dragging)
  const progress = useMobileSider((state) => state.progress)
  const visible = progress > 0
  const transition = dragging ? 'none' : undefined
  const pointerEvents = visible ? 'auto' : 'none'

  return (
    <div
      className={styles.drawer}
      style={{
        transform: `translateX(${(progress - 1) * 100}%)`,
        pointerEvents,
        transition,
      }}
      aria-hidden={!visible}
    >
      <Sider mobile />
    </div>
  )
}
