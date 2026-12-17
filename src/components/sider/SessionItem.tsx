import clsx from 'clsx'
import { memo, useRef, useState, type TouchEvent } from 'react'
import { useTranslate } from '../../i18n/index.js'
import {
  IconArchiveOutline16,
  IconCheckedOutline14,
  IconDownloadOutline16,
  IconEditOutline16,
  IconEllipsisOutline16,
  IconPinOutline16,
  IconPromptOutline16,
  IconSelectOutline16,
  IconTrashOutline16,
} from '../base/icons.js'
import { BackupError, exportHistory } from '../../services/chat/backup.js'
import {
  archiveSession,
  pinSession,
  renameSession,
  selectSession,
} from '../../services/chat/store.js'
import type { SessionSummary } from '../../services/chat/types.js'
import { saveFile } from '../../services/fileSave.js'
import { IconButton } from '../base/IconButton.js'
import { Menu } from '../base/Menu.js'
import { showToast } from '../base/toastState.js'
import { closeMobileSider } from './mobileSiderState.js'
import { openSessionPrompt } from '../session/sessionPromptState.js'
import { haptic } from '../../services/haptics.js'
import styles from './SessionItem.module.css'

/** 长按时长，与系统列表交互习惯一致 */
const LONG_PRESS_MS = 450
/** 移动超过该距离视为滚动，取消长按 */
const LONG_PRESS_SLOP = 10

export const SessionItem = memo(function SessionItem({
  session,
  active,
  selecting = false,
  selected = false,
  onToggleSelect,
  onSelectMode,
  onDelete,
}: {
  session: SessionSummary
  active: boolean
  /** 多选模式：点击切换选中，隐藏更多按钮 */
  selecting?: boolean
  selected?: boolean
  onToggleSelect?: (id: string) => void
  /** 菜单「多选」进入多选模式 */
  onSelectMode?: () => void
  onDelete: () => void
}) {
  const t = useTranslate()
  const [editing, setEditing] = useState(false)
  // 菜单开合由条目接管：长按计时器和 contextmenu 可能先后触发，
  // 都只应“打开”，不能各自 toggle 一次（否则浮窗闪一下就被关掉）。
  const [menuOpen, setMenuOpen] = useState(false)
  const pressTimer = useRef(0)
  const longPressedRef = useRef(false)
  const pressStartRef = useRef({ x: 0, y: 0 })
  // 菜单关闭后导出仍在进行，避免重复点击同时写同一个文件。
  const exportingRef = useRef(false)
  const displayTitle = session.title || t('untitledChat')

  const fireMenu = () => {
    longPressedRef.current = true
    haptic('longPress')
    setMenuOpen(true)
  }

  /** 只导出该会话，归档里仍带 manifest、索引和这轮对话的图片原件。 */
  const exportChat = async () => {
    if (exportingRef.current) {
      return
    }
    exportingRef.current = true
    try {
      const { name, blob } = await exportHistory(session.id)
      const saved = await saveFile(name, blob)
      showToast(
        saved
          ? { key: 'historyExportSavedTo', params: { name: saved } }
          : { key: 'historyExportDownloading' }
      )
    } catch (error) {
      showToast({
        key: 'historyExportFailed',
        params: {
          message:
            error instanceof BackupError
              ? t(error.key)
              : error instanceof Error
                ? error.message
                : String(error),
        },
        type: 'error',
      })
    } finally {
      exportingRef.current = false
    }
  }

  const cancelLongPress = () => {
    window.clearTimeout(pressTimer.current)
  }

  const onTouchStart = (event: TouchEvent<HTMLDivElement>) => {
    if (selecting || editing) {
      return
    }
    const touch = event.touches[0]
    pressStartRef.current = { x: touch?.clientX ?? 0, y: touch?.clientY ?? 0 }
    longPressedRef.current = false
    cancelLongPress()
    pressTimer.current = window.setTimeout(fireMenu, LONG_PRESS_MS)
  }

  const onTouchMove = (event: TouchEvent<HTMLDivElement>) => {
    const touch = event.touches[0]
    const dx = (touch?.clientX ?? 0) - pressStartRef.current.x
    const dy = (touch?.clientY ?? 0) - pressStartRef.current.y
    if (Math.abs(dx) > LONG_PRESS_SLOP || Math.abs(dy) > LONG_PRESS_SLOP) {
      cancelLongPress()
    }
  }

  if (editing) {
    const finish = (title: string) => {
      setEditing(false)
      if (title.trim() && title.trim() !== displayTitle) {
        renameSession(session.id, title.trim())
      }
    }
    return (
      <input
        className={styles.renameInput}
        defaultValue={displayTitle}
        autoFocus
        onFocus={(event) => event.target.select()}
        onBlur={(event) => finish(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
            finish(event.currentTarget.value)
          } else if (event.key === 'Escape') {
            setEditing(false)
          }
        }}
      />
    )
  }

  return (
    <div
      data-session-id={session.id}
      className={clsx(
        styles.item,
        active && styles.active,
        selecting && selected && styles.selected
      )}
      onClick={() => {
        // 长按唤起菜单后的 click 不当作打开会话
        if (longPressedRef.current) {
          longPressedRef.current = false
          return
        }
        if (selecting) {
          haptic()
          onToggleSelect?.(session.id)
          return
        }
        haptic()
        selectSession(session.id)
        closeMobileSider()
      }}
      onTouchStart={onTouchStart}
      onTouchMove={onTouchMove}
      onTouchEnd={cancelLongPress}
      onTouchCancel={cancelLongPress}
      onContextMenu={(event) => {
        // 桌面右键 / 部分机型的长按 contextmenu 也唤起菜单
        event.preventDefault()
        if (!selecting && !editing) {
          fireMenu()
        }
      }}
    >
      {selecting ? (
        <span
          data-select-check
          className={clsx(styles.check, selected && styles.checked)}
          // 拖选由 Sider 在 pointerdown 时接管；这里的 click 不再冒泡去切换一次
          onClick={(event) => event.stopPropagation()}
        >
          {selected ? <IconCheckedOutline14 /> : null}
        </span>
      ) : null}
      <div className={styles.title}>
        {session.pinned ? (
          <span className={styles.pinMark}>
            <IconPinOutline16 />
          </span>
        ) : null}
        {displayTitle}
      </div>
      {selecting ? null : (
        <div className={styles.action} onClick={(event) => event.stopPropagation()}>
          <Menu
            open={menuOpen}
            onOpenChange={setMenuOpen}
            options={[
              {
                key: 'rename',
                label: t('sessionItemMenuRenameOption'),
                icon: <IconEditOutline16 />,
                onSelect: () => setEditing(true),
              },
              {
                key: 'pin',
                label: t(
                  session.pinned ? 'sessionItemMenuUnpinOption' : 'sessionItemMenuPinOption'
                ),
                icon: <IconPinOutline16 />,
                onSelect: () => pinSession(session.id, !session.pinned),
              },
              {
                key: 'archive',
                label: t('sessionItemMenuArchiveOption'),
                icon: <IconArchiveOutline16 />,
                onSelect: () => {
                  if (archiveSession(session.id, true)) {
                    haptic('confirm')
                    showToast({ key: 'chatArchived' })
                  }
                },
              },
              {
                key: 'multi',
                label: t('sessionItemMenuMultiSelectOption'),
                icon: <IconSelectOutline16 />,
                onSelect: () => onSelectMode?.(),
              },
              {
                key: 'prompt',
                label: t('sessionPromptMenu'),
                icon: <IconPromptOutline16 />,
                onSelect: () => {
                  closeMobileSider()
                  openSessionPrompt(session.id)
                },
              },
              {
                key: 'export',
                label: t('sessionItemMenuExportOption'),
                icon: <IconDownloadOutline16 />,
                onSelect: () => {
                  haptic('confirm')
                  void exportChat()
                },
              },
              {
                key: 'delete',
                label: t('delete'),
                icon: <IconTrashOutline16 />,
                danger: true,
                onSelect: onDelete,
              },
            ]}
          >
            {({ open, toggle }) => (
              <IconButton
                icon={<IconEllipsisOutline16 />}
                aria-label={t('more')}
                aria-expanded={open}
                onClick={() => {
                  haptic()
                  toggle()
                }}
              />
            )}
          </Menu>
        </div>
      )}
    </div>
  )
})
