import clsx from 'clsx'
import { memo, useState } from 'react'
import { useTranslate } from '../../i18n/index.js'
import { useUploads, type UploadTask } from '../../services/attachments.js'
import type { DraftAttachment } from '../../services/chat/drafts.js'
import { IconCloseFill14, IconRefreshOutline16 } from '../base/icons.js'
import { Tooltip } from '../base/Tooltip.js'
import { FileCard } from '../files/FileCard.js'
import { useFileView } from '../files/useFileView.js'
import { ImageLightbox } from '../messages/ImageLightbox.js'
import styles from './ChatInput.module.css'

const UPLOADING: UploadTask = { status: 'uploading' }

/** 列表只随草稿附件变化更新；每张卡片独立订阅自己的上传状态。 */
export const DraftAttachments = memo(function DraftAttachments({
  items,
  onRetry,
  onRemove,
}: {
  items: DraftAttachment[]
  onRetry: (id: string) => void
  onRemove: (id: string) => void
}) {
  if (items.length === 0) {
    return null
  }
  return (
    <div className={styles.attachments}>
      {items.map((item) => (
        <AttachmentItem
          key={item.id}
          item={item}
          onRetry={() => onRetry(item.id)}
          onRemove={() => onRemove(item.id)}
        />
      ))}
    </div>
  )
})

/** 输入框里的文件：图片显示缩略图，其余显示文件卡片 */
const AttachmentItem = ({
  item,
  onRetry,
  onRemove,
}: {
  item: DraftAttachment
  onRetry: () => void
  onRemove: () => void
}) => {
  const t = useTranslate()
  const { image, url, link } = useFileView(item.file, item.file.name)
  const [viewer, setViewer] = useState<{
    top: number
    left: number
    width: number
    height: number
  } | null>(null)
  const task = useUploads((state) => state.tasks[item.id] ?? UPLOADING)
  // OpenAI 协议附件只保留本地原件，UI 按“已完成”展示
  const status = task.status === 'local' ? 'done' : task.status
  const error = task.status === 'error' ? t(task.error.key, task.error.params) : undefined
  // 过大、格式不支持等重试无效的失败只提示原因，需删除后再发送
  const retry = task.status === 'error' && task.retryable ? onRetry : undefined
  const failed = status === 'error'
  const retryLabel = t('uploadRetry', { message: error ?? t('uploadFileStatusFailed') })
  // 「上传失败」只显示重试图标，其余原因写在图片上：可重试时在图标下方，不可重试时贴底
  const showReason = failed && error !== undefined && error !== t('uploadFileStatusFailed')
  const preview = url ? <img src={url} alt={item.file.name} /> : null
  return image && url !== null ? (
    <div
      className={clsx(styles.attachment, failed && styles.attachmentFailed)}
      title={error ?? item.file.name}
      onClick={(event) => {
        // 草稿图片始终看本地原件；上传中/失败时也能放大，按钮区域不触发。
        // 查看器是 portal，事件会沿 React 树冒泡回来；用 DOM contains 把它的点击排除。
        if (
          !url ||
          !event.currentTarget.contains(event.target as Node) ||
          (event.target as HTMLElement).closest('button, a')
        ) {
          return
        }
        const imageEl = event.currentTarget.querySelector('img')
        if (!imageEl) {
          return
        }
        const rect = imageEl.getBoundingClientRect()
        setViewer({
          top: rect.top,
          left: rect.left,
          width: rect.width,
          height: rect.height,
        })
      }}
    >
      {preview}
      {status === 'uploading' ? <div className={styles.uploading} /> : null}
      {failed && retry ? (
        <Tooltip content={retryLabel}>
          <button type="button" className={styles.failed} aria-label={retryLabel} onClick={retry}>
            <IconRefreshOutline16 />
            {showReason ? <span className={styles.failedReason}>{error}</span> : null}
          </button>
        </Tooltip>
      ) : null}
      {failed && !retry ? (
        <div className={clsx(styles.failed, styles.failedStatic)} aria-label={error}>
          {showReason ? <span className={styles.failedReason}>{error}</span> : null}
        </div>
      ) : null}
      <button
        type="button"
        className={clsx(styles.remove, failed && !retry && styles.invalidRemove)}
        aria-label={t('delete')}
        onClick={onRemove}
      >
        <IconCloseFill14 />
      </button>
      {viewer && url ? (
        <ImageLightbox
          src={url}
          alt={item.file.name}
          origin={viewer}
          onClose={() => setViewer(null)}
        />
      ) : null}
    </div>
  ) : (
    <FileCard
      name={item.file.name}
      size={item.file.size}
      status={status}
      link={link}
      error={error}
      onRetry={retry}
      onRemove={onRemove}
    />
  )
}
