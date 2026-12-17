import { useEffect, useRef, type KeyboardEvent, type PointerEvent } from 'react'
import clsx from 'clsx'
import styles from './Slider.module.css'

/**
 * 四档离散滑杆：指针拖动 / 点击轨道 / 方向键都可操作。
 * 用 pointer capture 保证手指移出轨道后仍能继续拖动。
 * `capsule` 是思考强度用的粗胶囊样式：整条渐变轨道 + 白色圆钮。
 */
export const Slider = ({
  value,
  min = 0,
  max,
  step = 1,
  onChange,
  onStep,
  disabled = false,
  ariaLabel,
  valueText,
  ticks,
  variant = 'default',
}: {
  value: number
  min?: number
  max: number
  step?: number
  onChange: (value: number) => void
  /** 档位真正变化时触发（用于触感），拖到同一档不会重复触发 */
  onStep?: (value: number) => void
  disabled?: boolean
  ariaLabel: string
  valueText?: string
  ticks?: number
  variant?: 'default' | 'capsule'
}) => {
  const trackRef = useRef<HTMLDivElement>(null)
  const lastValueRef = useRef(value)
  useEffect(() => {
    lastValueRef.current = value
  }, [value])
  const clamp = (next: number) => Math.min(max, Math.max(min, next))
  const snap = (next: number) => clamp(min + Math.round((next - min) / step) * step)
  const emit = (next: number) => {
    if (next === lastValueRef.current) {
      return
    }
    lastValueRef.current = next
    onChange(next)
    onStep?.(next)
  }
  const setFromClientX = (clientX: number) => {
    const track = trackRef.current
    if (!track) {
      return
    }
    const rect = track.getBoundingClientRect()
    const ratio = rect.width > 0 ? (clientX - rect.left) / rect.width : 0
    emit(snap(min + ratio * (max - min)))
  }
  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (disabled) {
      return
    }
    event.preventDefault()
    event.currentTarget.setPointerCapture(event.pointerId)
    setFromClientX(event.clientX)
  }
  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if (disabled || (event.buttons & 1) === 0) {
      return
    }
    setFromClientX(event.clientX)
  }
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (disabled) {
      return
    }
    if (event.key === 'ArrowLeft' || event.key === 'ArrowDown') {
      event.preventDefault()
      emit(clamp(lastValueRef.current - step))
    } else if (event.key === 'ArrowRight' || event.key === 'ArrowUp') {
      event.preventDefault()
      emit(clamp(lastValueRef.current + step))
    } else if (event.key === 'Home') {
      event.preventDefault()
      emit(min)
    } else if (event.key === 'End') {
      event.preventDefault()
      emit(max)
    }
  }
  const percent = max === min ? 0 : ((value - min) / (max - min)) * 100
  const capsule = variant === 'capsule'
  // 胶囊两端要留出圆钮半径，否则 0%/100% 时白色圆钮会溢出轨道
  const thumbStyle = capsule
    ? { left: `calc(${percent}% + ${14 - percent * 0.28}px)` }
    : { left: `${percent}%` }

  return (
    <div
      className={clsx(
        styles.slider,
        capsule && styles.capsuleSlider,
        disabled && styles.disabled
      )}
      role="slider"
      tabIndex={disabled ? -1 : 0}
      aria-label={ariaLabel}
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuenow={value}
      aria-valuetext={valueText}
      aria-disabled={disabled || undefined}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onKeyDown={onKeyDown}
    >
      <div ref={trackRef} className={clsx(styles.track, capsule && styles.capsuleTrack)}>
        {capsule ? null : <div className={styles.fill} style={{ width: `${percent}%` }} />}
        {ticks
          ? Array.from({ length: ticks }, (_, index) => (
              <span
                key={index}
                className={clsx(styles.tick, capsule && styles.capsuleTick)}
                style={{ left: `${(index / (ticks - 1)) * 100}%` }}
              />
            ))
          : null}
        <span
          className={clsx(styles.thumb, capsule && styles.capsuleThumb)}
          style={thumbStyle}
        />
      </div>
    </div>
  )
}
