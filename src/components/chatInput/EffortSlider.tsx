import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent,
} from 'react'
import clsx from 'clsx'
import styles from './EffortSlider.module.css'

/** 旋钮宽度的一半；填充和旋钮都在轨道两端留出这段距离，避免溢出圆角。 */
const KNOB_INSET = 15
const SNAP_MS = 190

const BLUE: [number, number, number] = [77, 147, 248]
const VIOLET: [number, number, number] = [147, 51, 234]
const DEEP: [number, number, number] = [76, 29, 149]

const clamp01 = (value: number) => Math.min(1, Math.max(0, value))
const mix = (from: [number, number, number], to: [number, number, number], t: number) => {
  const k = clamp01(t)
  return from.map((v, i) => Math.round(v + (to[i] - v) * k)) as [number, number, number]
}
const rgb = (color: [number, number, number]) => `rgb(${color[0]}, ${color[1]}, ${color[2]})`

/** 和参考插件一致的蓝 → 紫 → 深紫轨迹，档位少时也保持位置驱动的颜色。 */
export const effortColorAt = (pct: number): [number, number, number] => {
  const t = clamp01(pct)
  if (t <= 1 / 3) {
    return BLUE
  }
  if (t <= 2 / 3) {
    return mix(BLUE, VIOLET, (t - 1 / 3) / (1 / 3))
  }
  return mix(VIOLET, DEEP, (t - 2 / 3) / (1 / 3))
}

export const effortTextColorAt = (pct: number): string => {
  const t = clamp01(pct)
  if (t <= 1 / 3) {
    return '#4d93f8'
  }
  return rgb(mix(VIOLET, [167, 139, 250], (t - 2 / 3) / (1 / 3)))
}

/** 星点位置是「可见填充区」的百分比；复制一份放在两倍宽字段的后半段，形成无缝向左流动。 */
const STARS = [
  { x: 7, y: 24, delay: 0.1, size: 3 },
  { x: 13, y: 68, delay: 1.3, size: 2 },
  { x: 22, y: 38, delay: 0.7, size: 3 },
  { x: 30, y: 76, delay: 2.1, size: 2 },
  { x: 38, y: 20, delay: 1.7, size: 2 },
  { x: 45, y: 58, delay: 0.4, size: 3 },
  { x: 53, y: 30, delay: 2.5, size: 2 },
  { x: 62, y: 70, delay: 1.1, size: 2 },
  { x: 70, y: 42, delay: 0.9, size: 3 },
  { x: 78, y: 24, delay: 2.8, size: 2 },
  { x: 85, y: 64, delay: 1.9, size: 2 },
  { x: 92, y: 46, delay: 0.3, size: 2 },
]

/** 最低/最高档的完整跨越时长；档位越高，星光从右旋钮向左流得越快。 */
const FLOW_SLOW_SECONDS = 3.6
const FLOW_FAST_SECONDS = 1.35

/** 两倍宽字段里的前后两份星点：后半份是前半份平移一整条填充宽度，循环时无缝衔接。 */
const FLOW_STARS = STARS.flatMap((star, index) =>
  [0, 50].map((offset) => ({
    key: `${index}-${offset}`,
    left: star.x / 2 + offset,
    top: star.y,
    delay: star.delay,
    size: star.size,
  }))
)

const easeOutCubic = (t: number) => 1 - Math.pow(1 - t, 3)

/**
 * 思考强度条：
 * - 拖动时完全跟手（无极），不会一格一格吸；
 * - 松手后从当前位置平滑吸附到最近的档位；
 * - 每跨过一档只反馈一次触感，强度由父组件的 onStep 决定；
 * - 轨道填充按位置从蓝渐到紫，最高档带紫色辉光和星点。
 */
export const EffortSlider = ({
  value,
  max,
  disabled = false,
  ariaLabel,
  valueText,
  onCommit,
  onPreview,
  onStep,
}: {
  value: number
  max: number
  disabled?: boolean
  ariaLabel: string
  valueText?: string
  /** 松手/键盘操作后真正落档 */
  onCommit: (index: number) => void
  /** 拖动过程中最近档位的预览（null 表示回到已提交值） */
  onPreview?: (index: number | null) => void
  /** 每跨过一档触发一次；用于触感 */
  onStep?: (index: number) => void
}) => {
  const trackRef = useRef<HTMLDivElement>(null)
  const [dragPct, setDragPct] = useState<number | null>(null)
  const [dragging, setDragging] = useState(false)
  const [snapping, setSnapping] = useState(false)
  const draggingRef = useRef(false)
  const dragPctRef = useRef(0)
  const snapFrameRef = useRef(0)
  const pointerIdRef = useRef<number | null>(null)
  const lastStepRef = useRef(value)
  const valueRef = useRef(value)
  valueRef.current = value

  const valuePct = max > 0 ? value / max : 0
  const pct = dragPct ?? valuePct
  const energy = clamp01((pct - 1 / 3) / (2 / 3))
  const fillEdge = pct * 100
  const thumbLeft = `calc(${fillEdge}% + ${KNOB_INSET - fillEdge * 0.3}px)`
  const fillWidth = `calc(${fillEdge}% + ${KNOB_INSET - fillEdge * 0.3}px)`
  const color = effortColorAt(pct)
  // 速度按已落定的档位计算：拖动时星光只跟随填充变形，不会因为每帧改 duration 而跳相位。
  const flowLevel = max > 0 ? value / max : 0
  const flowDuration = FLOW_SLOW_SECONDS + (FLOW_FAST_SECONDS - FLOW_SLOW_SECONDS) * flowLevel

  useEffect(() => {
    if (!draggingRef.current && dragPct === null) {
      lastStepRef.current = value
    }
  }, [value, dragPct])

  useEffect(() => {
    return () => {
      if (snapFrameRef.current) {
        cancelAnimationFrame(snapFrameRef.current)
      }
    }
  }, [])

  const pctAt = (clientX: number) => {
    const track = trackRef.current
    if (!track) {
      return null
    }
    const rect = track.getBoundingClientRect()
    const usable = rect.width - KNOB_INSET * 2
    return usable > 0 ? clamp01((clientX - rect.left - KNOB_INSET) / usable) : null
  }

  const animateSnap = (targetPct: number) => {
    if (snapFrameRef.current) {
      cancelAnimationFrame(snapFrameRef.current)
    }
    const from = dragPctRef.current
    const started = performance.now()
    setSnapping(true)
    const step = (now: number) => {
      const t = Math.min(1, (now - started) / SNAP_MS)
      const next = from + (targetPct - from) * easeOutCubic(t)
      dragPctRef.current = next
      setDragPct(t < 1 ? next : null)
      if (t < 1) {
        snapFrameRef.current = requestAnimationFrame(step)
        return
      }
      snapFrameRef.current = 0
      setSnapping(false)
      onPreview?.(null)
    }
    snapFrameRef.current = requestAnimationFrame(step)
  }

  const finishDrag = (cancelled = false) => {
    if (!draggingRef.current) {
      return
    }
    draggingRef.current = false
    setDragging(false)
    pointerIdRef.current = null
    if (cancelled) {
      dragPctRef.current = valuePct
      setDragPct(null)
      lastStepRef.current = valueRef.current
      onPreview?.(null)
      return
    }
    const targetIndex = max > 0 ? Math.round(dragPctRef.current * max) : 0
    lastStepRef.current = targetIndex
    onCommit(targetIndex)
    animateSnap(max > 0 ? targetIndex / max : 0)
  }

  const setFromPointer = (clientX: number, initial: boolean) => {
    const next = pctAt(clientX)
    if (next === null) {
      return
    }
    dragPctRef.current = next
    setDragPct(next)
    const index = max > 0 ? Math.round(next * max) : 0
    if (index !== lastStepRef.current) {
      lastStepRef.current = index
      onStep?.(index)
    }
    onPreview?.(index)
    if (initial) {
      return
    }
  }

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (disabled || draggingRef.current) {
      return
    }
    event.preventDefault()
    if (snapFrameRef.current) {
      cancelAnimationFrame(snapFrameRef.current)
      snapFrameRef.current = 0
    }
    setSnapping(false)
    draggingRef.current = true
    setDragging(true)
    pointerIdRef.current = event.pointerId
    lastStepRef.current = valueRef.current
    try {
      event.currentTarget.setPointerCapture(event.pointerId)
    } catch {
      // 指针捕获失败时仍可由 pointerup 结束
    }
    // 点按也先跟到手指位置，松手后再吸附到最近档。
    setFromPointer(event.clientX, true)
  }

  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current || event.pointerId !== pointerIdRef.current) {
      return
    }
    setFromPointer(event.clientX, false)
  }

  const onPointerUp = (event: PointerEvent<HTMLDivElement>) => {
    if (event.pointerId === pointerIdRef.current) {
      finishDrag()
    }
  }

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (disabled) {
      return
    }
    let next: number | null = null
    if (event.key === 'ArrowLeft' || event.key === 'ArrowDown') {
      next = value - 1
    } else if (event.key === 'ArrowRight' || event.key === 'ArrowUp') {
      next = value + 1
    } else if (event.key === 'Home') {
      next = 0
    } else if (event.key === 'End') {
      next = max
    }
    if (next === null) {
      return
    }
    event.preventDefault()
    const target = Math.max(0, Math.min(max, next))
    if (target === value) {
      return
    }
    onStep?.(target)
    onCommit(target)
    onPreview?.(null)
  }

  return (
    <div
      className={clsx(
        styles.slider,
        disabled && styles.disabled,
        (dragging || snapping) && styles.noTransition
      )}
      role="slider"
      tabIndex={disabled ? -1 : 0}
      aria-label={ariaLabel}
      aria-valuemin={0}
      aria-valuemax={max}
      aria-valuenow={value}
      aria-valuetext={valueText}
      aria-disabled={disabled || undefined}
      onKeyDown={onKeyDown}
    >
      <div
        ref={trackRef}
        className={styles.track}
        style={{ '--energy': energy } as CSSProperties}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={() => finishDrag(true)}
      >
        <div
          className={styles.fill}
          style={{
            width: fillWidth,
            backgroundImage: `linear-gradient(90deg, ${rgb(BLUE)}, ${rgb(color)})`,
          }}
        />
        <div
          className={styles.stars}
          style={{
            width: fillWidth,
            opacity: energy > 0 ? 1 : 0,
          }}
        >
          <div className={styles.starField} style={{ animationDuration: `${flowDuration}s` }}>
            {FLOW_STARS.map((star) => (
              <span
                key={star.key}
                className={styles.star}
                style={{
                  left: `${star.left}%`,
                  top: `${star.top}%`,
                  width: star.size,
                  height: star.size,
                  animationDelay: `${star.delay}s`,
                }}
              />
            ))}
          </div>
        </div>
        {Array.from({ length: max + 1 }, (_, index) => {
          const tickPct = max > 0 ? (index / max) * 100 : 0
          return (
            <span
              key={index}
              className={styles.tick}
              style={{
                left: `calc(${tickPct}% + ${KNOB_INSET - tickPct * 0.3}px)`,
                backgroundColor:
                  tickPct <= fillEdge + 0.5
                    ? 'rgba(255, 255, 255, 0.62)'
                    : 'rgba(170, 170, 178, 0.5)',
              }}
            />
          )
        })}
        <span className={styles.thumb} style={{ left: thumbLeft }} />
      </div>
    </div>
  )
}
