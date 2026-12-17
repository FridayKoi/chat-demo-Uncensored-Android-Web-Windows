import { create } from 'zustand'

/**
 * 移动端侧栏抽屉：open 表示逻辑上的开/合，progress 是 0–1 的连续位置。
 * 手势拖动时 progress 跟随手指；松手后按目标位置播放 CSS 过渡。
 */
type MobileSiderState = {
  open: boolean
  dragging: boolean
  progress: number
}

const clampProgress = (value: number) => Math.min(1, Math.max(0, value))

export const useMobileSider = create<MobileSiderState>(() => ({
  open: false,
  dragging: false,
  progress: 0,
}))

/** 按钮/返回键等非手势入口：直接过渡到完全打开 */
export const openMobileSider = () =>
  useMobileSider.setState({ open: true, dragging: false, progress: 1 })

/** 按钮/遮罩/返回键等非手势入口：直接过渡到完全收起 */
export const closeMobileSider = () =>
  useMobileSider.setState({ open: false, dragging: false, progress: 0 })

/** 手势拖动中：只更新连续位置，不改变逻辑开关 */
export const setSiderDrag = (progress: number) =>
  useMobileSider.setState({ dragging: true, progress: clampProgress(progress) })

/** 手势松手：按目标位置吸附，并恢复 CSS 过渡 */
export const endSiderDrag = (open: boolean) =>
  useMobileSider.setState({
    open,
    dragging: false,
    progress: open ? 1 : 0,
  })
