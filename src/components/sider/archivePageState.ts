import { create } from 'zustand'

/** 退出动画 200ms；留一点缓冲再卸载，避免最后几帧被 React 提前摘掉。 */
const EXIT_MS = 240

/** 归档列表独立页面；移动端与桌面端都铺满主区域，Android 返回键先关它。 */
type ArchivePageState = { open: boolean; closing: boolean }

export const useArchivePage = create<ArchivePageState>(() => ({ open: false, closing: false }))

let exitTimer = 0

export const openArchivePage = () => {
  window.clearTimeout(exitTimer)
  exitTimer = 0
  useArchivePage.setState({ open: true, closing: false })
}

export const closeArchivePage = () => {
  const { open, closing } = useArchivePage.getState()
  if (!open || closing) {
    return
  }
  useArchivePage.setState({ closing: true })
  exitTimer = window.setTimeout(() => {
    exitTimer = 0
    useArchivePage.setState({ open: false, closing: false })
  }, EXIT_MS)
}
