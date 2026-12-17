import { useEffect } from 'react'
import { useSearchPanel } from '../search/searchPanelState.js'
import { useSettingsDialog } from '../settings/settingsDialogState.js'
import {
  endSiderDrag,
  setSiderDrag,
  useMobileSider,
} from './mobileSiderState.js'

/** 快速轻扫：短时间内的较小位移也生效，贴近原生手势手感 */
const FLICK_DISTANCE = 32
const FLICK_DURATION = 250
/** 首次位移超过该值才锁定方向，过滤按下瞬间的抖动 */
const DIRECTION_SLOP = 10
/** 抬手时水平位移至少是垂直位移的这么多倍，斜向滚动不触发 */
const HORIZONTAL_RATIO = 1.5
/** 锁定方向时垂直位移超过水平位移的该比例即判定为纵向滚动 */
const VERTICAL_RATIO = 1.2

/** 有浮层时手势不作数：设置页、确认 Modal、搜索结果面板都会盖住或接管屏幕 */
const overlayOpen = () =>
  useSettingsDialog.getState().open ||
  useSearchPanel.getState().entry !== null ||
  [...document.querySelectorAll('[role="dialog"]')].some(
    (element) => !String(element.className).includes('page-')
  )

/** 长按选词或选中文字后拖动时不应切换抽屉 */
const hasTextSelection = () => {
  const selection = window.getSelection()
  return selection !== null && !selection.isCollapsed && selection.toString() !== ''
}

const isEditable = (target: EventTarget | null) =>
  target instanceof Element &&
  target.closest('input, textarea, [contenteditable]:not([contenteditable="false"])') !== null

/**
 * 触摸点落在可横向滚动的容器内，且该容器还能朝手势方向继续滚动时，把手势让给容器。
 */
const scrollsHorizontally = (target: EventTarget | null, deltaX: number) => {
  for (
    let element = target instanceof Element ? target : null;
    element && element !== document.body;
    element = element.parentElement
  ) {
    if (element.scrollWidth <= element.clientWidth) {
      continue
    }
    if (!/auto|scroll/.test(getComputedStyle(element).overflowX)) {
      continue
    }
    const max = element.scrollWidth - element.clientWidth
    if (deltaX > 0 ? element.scrollLeft > 0 : element.scrollLeft < max - 1) {
      return true
    }
  }
  return false
}

const findTouch = (touches: TouchList, identifier: number) => {
  for (let index = 0; index < touches.length; index += 1) {
    const touch = touches.item(index)
    if (touch && touch.identifier === identifier) {
      return touch
    }
  }
  return null
}

/** 抽屉宽度与 CSS 中的 min(300px, 100vw - 48px) 保持一致 */
const drawerWidth = () => Math.min(300, window.innerWidth - 48)

type Gesture = {
  identifier: number
  startX: number
  startY: number
  startTime: number
  /** 按下时的抽屉状态：打开还是收起，锁定后不再改判 */
  mode: 'open' | 'close'
  /** 手势开始时的逻辑状态，用于中途取消时恢复 */
  startOpen: boolean
  /** 手势开始时已经走到哪一步，支持在动画中途继续拖 */
  startProgress: number
  /** 方向锁定结果；abandoned 表示本次手势已被排除 */
  locked: 'horizontal' | 'abandoned' | null
  moved: boolean
  target: EventTarget | null
}

/**
 * 移动端侧栏的连续拖动手势：
 * - 向右拖展开、向左拖收起，主内容和抽屉实时跟随手指
 * - 松手后按 50% 位置或快速轻扫方向吸附
 * - 起手位置不限；输入框、文字选择、可横向滚动容器、浮层会让手势作废
 * - 被动监听，不调用 preventDefault，避免干扰原生滚动
 */
export const useEdgeSwipe = (enabled: boolean) => {
  useEffect(() => {
    if (!enabled) {
      return
    }
    let gesture: Gesture | null = null

    const snapBack = (current: Gesture) => {
      if (current.moved) {
        endSiderDrag(current.startOpen)
      }
    }

    const onTouchStart = (event: TouchEvent) => {
      gesture = null
      if (event.touches.length !== 1 || overlayOpen()) {
        return
      }
      const touch = event.touches.item(0)
      if (!touch) {
        return
      }
      if (isEditable(event.target) || hasTextSelection()) {
        return
      }
      const state = useMobileSider.getState()
      gesture = {
        identifier: touch.identifier,
        startX: touch.clientX,
        startY: touch.clientY,
        startTime: Date.now(),
        mode: state.open ? 'close' : 'open',
        startOpen: state.open,
        startProgress: state.progress,
        locked: null,
        moved: false,
        target: event.target,
      }
    }

    const onTouchMove = (event: TouchEvent) => {
      if (!gesture) {
        return
      }
      if (event.touches.length > 1) {
        snapBack(gesture)
        gesture = null
        return
      }
      const touch = findTouch(event.touches, gesture.identifier)
      if (!touch) {
        return
      }
      if (gesture.locked === 'abandoned') {
        return
      }
      const deltaX = touch.clientX - gesture.startX
      const deltaY = touch.clientY - gesture.startY
      if (gesture.locked === null) {
        if (Math.abs(deltaX) < DIRECTION_SLOP && Math.abs(deltaY) < DIRECTION_SLOP) {
          return
        }
        if (Math.abs(deltaX) < Math.abs(deltaY) * VERTICAL_RATIO) {
          gesture.locked = 'abandoned'
          return
        }
        if (gesture.mode === 'open' ? deltaX <= 0 : deltaX >= 0) {
          gesture.locked = 'abandoned'
          return
        }
        if (scrollsHorizontally(gesture.target, deltaX)) {
          gesture.locked = 'abandoned'
          return
        }
        gesture.locked = 'horizontal'
        gesture.moved = true
      }
      const width = drawerWidth()
      if (width <= 0) {
        return
      }
      // 直接更新状态：不依赖 rAF，页面不可见/无焦点时也能跟随
      setSiderDrag(gesture.startProgress + deltaX / width)
    }

    const onTouchEnd = (event: TouchEvent) => {
      const current = gesture
      gesture = null
      if (!current || !current.moved) {
        return
      }
      const touch = findTouch(event.changedTouches, current.identifier)
      if (!touch || overlayOpen() || hasTextSelection()) {
        snapBack(current)
        return
      }
      const deltaX = touch.clientX - current.startX
      const deltaY = touch.clientY - current.startY
      if (Math.abs(deltaX) <= Math.abs(deltaY) * HORIZONTAL_RATIO) {
        snapBack(current)
        return
      }
      if (current.mode === 'open' ? deltaX <= 0 : deltaX >= 0) {
        snapBack(current)
        return
      }
      const width = drawerWidth()
      if (width <= 0) {
        snapBack(current)
        return
      }
      const progress = Math.min(1, Math.max(0, current.startProgress + deltaX / width))
      const elapsed = Date.now() - current.startTime
      const flicked = Math.abs(deltaX) >= FLICK_DISTANCE && elapsed <= FLICK_DURATION
      const open =
        current.mode === 'open'
          ? flicked || progress >= 0.5
          : !(flicked || progress <= 0.5)
      endSiderDrag(open)
    }

    const onTouchCancel = () => {
      if (gesture) {
        snapBack(gesture)
      }
      gesture = null
    }

    document.addEventListener('touchstart', onTouchStart, { passive: true })
    document.addEventListener('touchmove', onTouchMove, { passive: true })
    document.addEventListener('touchend', onTouchEnd, { passive: true })
    document.addEventListener('touchcancel', onTouchCancel, { passive: true })
    return () => {
      document.removeEventListener('touchstart', onTouchStart)
      document.removeEventListener('touchmove', onTouchMove)
      document.removeEventListener('touchend', onTouchEnd)
      document.removeEventListener('touchcancel', onTouchCancel)
    }
  }, [enabled])
}
