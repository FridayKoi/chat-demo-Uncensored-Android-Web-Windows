import { IconCameraOutline24, IconFileOutline24, IconGalleryOutline24 } from '../base/icons.js'
import { Modal } from '../base/Modal.js'
import { useTranslate } from '../../i18n/index.js'
import styles from './AttachmentPicker.module.css'

/** 附件入口：拍照 / 相册 / 文件，对应 DS 输入框下方的三个按钮。 */
export const AttachmentPicker = ({
  onClose,
  onCamera,
  onGallery,
  onFile,
}: {
  onClose: () => void
  onCamera: () => void
  onGallery: () => void
  onFile: () => void
}) => {
  const t = useTranslate()
  return (
    <Modal sheet closable title={t('uploadFile')} onClose={onClose}>
      <div className={styles.grid}>
        <button type="button" className={styles.item} onClick={onCamera}>
          <IconCameraOutline24 />
          <span>{t('attachCamera')}</span>
        </button>
        <button type="button" className={styles.item} onClick={onGallery}>
          <IconGalleryOutline24 />
          <span>{t('attachGallery')}</span>
        </button>
        <button type="button" className={styles.item} onClick={onFile}>
          <IconFileOutline24 />
          <span>{t('attachFile')}</span>
        </button>
      </div>
    </Modal>
  )
}
