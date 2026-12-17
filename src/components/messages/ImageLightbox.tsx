import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type MouseEvent,
  type PointerEvent,
} from 'react'
import { createPortal } from 'react-dom'
import { useTranslate } from '../../i18n/index.js'
import { IconCloseOutline16 } from '../base/icons.js'
import styles from './ImageLightbox.module.css'

type Rect = { top: number; left: number; width: number; height: number }

const EXIT_MS = 220
/** 双击 / 双击间隔判定；单击收起要等双击窗口过去 */
const TAP_TOGGLE_MS = 280
const TAP_CLOSE_DELAY = 320

/**
 * 图片查看器：点击后展开成覆盖整屏的顶层（黑底 + 完整图片），
 * 双指捏合 1–5 倍、单指拖动、双击在 1 倍/2.5 倍间切换；收起时原路缩回缩略图。
 * 页面有 CSS zoom 时 rect/innerWidth 是视觉尺寸，fixed 元素按布局尺寸渲染，需除以 zoom 统一。
 */
export const ImageLightbox = ({
  src,
  alt,
  origin,
  onClose,
}: {
  src: string
  alt: string
  origin: Rect
  onClose: () => void
}) => {
  const t = useTranslate()
  const zoom = (() => {
    const value = Number.parseFloat(getComputedStyle(document.documentElement).zoom)
    return Number.isFinite(value) && value > 0 ? value : 1
  })()
  const originLayout: Rect = {
    top: origin.top / zoom,
    left: origin.left / zoom,
    width: origin.width / zoom,
    height: origin.height / zoom,
  }
  const [expanded, setExpanded] = useState(false)
  const [closing, setClosing] = useState(false)
  const [viewerRect, setViewerRect] = useState<Rect | null>(null)
  const [scale, setScale] = useState(1)
  const [offset, setOffset] = useState({ x: 0, y: 0 })
  const closingRef = useRef(false)
  const exitTimer = useRef(0)
  const entranceFrame = useRef(0)
  const onCloseRef = useRef(onClose)
  const frameRef = useRef<HTMLButtonElement>(null)
  const boundsRef = useRef({ width: 1, height: 1 })
  const scaleRef = useRef(1)
  const offsetRef = useRef({ x: 0, y: 0 })
  const pointers = useRef(new Map<number, { x: number; y: number }>())
  const pinchDistRef = useRef(0)
  const dragRef = useRef<{ x: number; y: number; offset: { x: number; y: number } } | null>(null)
  const movedRef = useRef(false)
  const tapRef = useRef({ time: 0, x: 0, y: 0 })
  const tapTimer = useRef(0)
  onCloseRef.current = onClose

  /** 按“视口 × 当前倍率”计算可拖动范围，避免过渡动画中 clientWidth 忽大忽小 */
  const clampOffset = (nextScale: number, nextOffset: { x: number; y: number }) => {
    const maxX = (boundsRef.current.width * (nextScale - 1)) / 2
    const maxY = (boundsRef.current.height * (nextScale - 1)) / 2
    return {
      x: nextScale === 1 ? 0 : Math.min(maxX, Math.max(-maxX, nextOffset.x)),
      y: nextScale === 1 ? 0 : Math.min(maxY, Math.max(-maxY, nextOffset.y)),
    }
  }

  const applyZoom = (nextScale: number, nextOffset = offsetRef.current) => {
    const clamped = Math.min(5, Math.max(1, nextScale))
    const offset = clampOffset(clamped, nextOffset)
    scaleRef.current = clamped
    offsetRef.current = offset
    setScale(clamped)
    setOffset(offset)
  }

  const requestClose = useCallback(() => {
    if (closingRef.current) {
      return
    }
    closingRef.current = true
    applyZoom(1, { x: 0, y: 0 })
    setClosing(true)
    setExpanded(false)
    exitTimer.current = window.setTimeout(() => onCloseRef.current(), EXIT_MS)
    // applyZoom 只读写 ref，不依赖渲染闭包
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useLayoutEffect(() => {
    const compute = () => {
      const activeZoom = (() => {
        const value = Number.parseFloat(getComputedStyle(document.documentElement).zoom)
        return Number.isFinite(value) && value > 0 ? value : 1
      })()
      const viewportWidth = window.innerWidth / activeZoom
      const viewportHeight = window.innerHeight / activeZoom
      boundsRef.current = { width: viewportWidth, height: viewportHeight }
      setViewerRect({ top: 0, left: 0, width: viewportWidth, height: viewportHeight })
      // 视口变化后，当前偏移可能越界
      const offset = clampOffset(scaleRef.current, offsetRef.current)
      offsetRef.current = offset
      setOffset(offset)
    }
    compute()
    window.addEventListener('resize', compute)
    return () => window.removeEventListener('resize', compute)
    // clampOffset 读写 ref
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    // 等初始位置先落到 DOM，再触发过渡。
    // rAF 在窗口被遮挡时会停摆，所以同时挂一个兜底 timer，谁先触发都行。
    const start = () => setExpanded(true)
    entranceFrame.current = requestAnimationFrame(start)
    const fallbackTimer = window.setTimeout(start, 120)
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        requestClose()
      }
    }
    document.addEventListener('keydown', onKeyDown)
    return () => {
      cancelAnimationFrame(entranceFrame.current)
      window.clearTimeout(fallbackTimer)
      window.clearTimeout(exitTimer.current)
      window.clearTimeout(tapTimer.current)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [requestClose])

  const pointerDistance = () => {
    const points = [...pointers.current.values()]
    if (points.length < 2) {
      return 0
    }
    return Math.hypot(points[0].x - points[1].x, points[0].y - points[1].y)
  }

  const onPointerDown = (event: PointerEvent<HTMLButtonElement>) => {
    if (!expanded || closing) {
      return
    }
    movedRef.current = false
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY })
    event.currentTarget.setPointerCapture(event.pointerId)
    if (pointers.current.size === 1) {
      dragRef.current = {
        x: event.clientX,
        y: event.clientY,
        offset: offsetRef.current,
      }
    } else if (pointers.current.size === 2) {
      // 捏合按“上一次两指间距”增量缩放，避免从起点累计导致一下到最大
      pinchDistRef.current = pointerDistance()
      dragRef.current = null
    }
  }

  const onPointerMove = (event: PointerEvent<HTMLButtonElement>) => {
    if (!pointers.current.has(event.pointerId)) {
      return
    }
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY })
    if (pointers.current.size >= 2) {
      const distance = pointerDistance()
      const last = pinchDistRef.current
      if (distance > 0 && last > 0) {
        applyZoom(scaleRef.current * (distance / last))
        movedRef.current = true
        pinchDistRef.current = distance
      }
      return
    }
    const drag = dragRef.current
    if (drag && scaleRef.current > 1) {
      // clientX 是视觉坐标，transform 用布局坐标，按 zoom 折算
      const dx = (event.clientX - drag.x) / zoom
      const dy = (event.clientY - drag.y) / zoom
      if (Math.abs(dx) > 2 || Math.abs(dy) > 2) {
        movedRef.current = true
      }
      applyZoom(scaleRef.current, { x: drag.offset.x + dx, y: drag.offset.y + dy })
    }
  }

  const onPointerEnd = (event: PointerEvent<HTMLButtonElement>) => {
    pointers.current.delete(event.pointerId)
    if (pointers.current.size === 0) {
      pinchDistRef.current = 0
      dragRef.current = null
      if (scaleRef.current <= 1.02) {
        applyZoom(1, { x: 0, y: 0 })
      }
    } else if (pointers.current.size === 1) {
      const point = [...pointers.current.values()][0]
      dragRef.current = {
        x: point.x,
        y: point.y,
        offset: offsetRef.current,
      }
    }
  }

  const onFrameClick = (event: MouseEvent<HTMLButtonElement>) => {
    if (movedRef.current) {
      movedRef.current = false
      return
    }
    const now = Date.now()
    const tap = tapRef.current
    const nearTap =
      now - tap.time <= TAP_TOGGLE_MS &&
      Math.hypot(event.clientX - tap.x, event.clientY - tap.y) < 48
    if (nearTap) {
      // 双击：1 倍 / 2.5 倍切换
      window.clearTimeout(tapTimer.current)
      tapRef.current = { time: 0, x: 0, y: 0 }
      applyZoom(scaleRef.current > 1 ? 1 : 2.5)
      return
    }
    // 单击：稍等一下确认不是双击，再收起查看器
    tapRef.current = { time: now, x: event.clientX, y: event.clientY }
    window.clearTimeout(tapTimer.current)
    tapTimer.current = window.setTimeout(() => requestClose(), TAP_CLOSE_DELAY)
  }

  const rect = expanded && viewerRect ? viewerRect : originLayout
  return createPortal(
    <div className={styles.root} role="dialog" aria-modal="true" aria-label={alt}>
      <div
        className={
          closing
            ? `${styles.backdrop} ${styles.closing}`
            : expanded
              ? `${styles.backdrop} ${styles.open}`
              : styles.backdrop
        }
        onClick={requestClose}
      />
      <button
        type="button"
        className={styles.close}
        aria-label={t('close')}
        onClick={requestClose}
      >
        <IconCloseOutline16 />
      </button>
      <button
        ref={frameRef}
        type="button"
        className={styles.frame}
        aria-label={alt}
        style={{
          top: rect.top,
          left: rect.left,
          width: rect.width,
          height: rect.height,
          borderRadius: expanded ? 0 : 16,
        }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerEnd}
        onPointerCancel={onPointerEnd}
        onWheel={(event) => {
          if (!expanded) {
            return
          }
          event.stopPropagation()
          applyZoom(scaleRef.current + (event.deltaY > 0 ? -0.25 : 0.25))
        }}
        onClick={onFrameClick}
      >
        <img
          src={src}
          alt={alt}
          draggable={false}
          style={{
            transform: `translate3d(${offset.x}px, ${offset.y}px, 0) scale(${scale})`,
          }}
        />
      </button>
    </div>,
    document.body
  )
}
