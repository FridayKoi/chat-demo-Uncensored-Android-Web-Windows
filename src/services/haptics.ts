export type HapticKind = 'tap' | 'confirm' | 'longPress'

type NativeBridge = {
  haptic?: (kind: HapticKind) => void
  /** 滑条档位：level 越大，原生震动幅度越长越强 */
  hapticLevel?: (level: number, max: number) => void
}

/**
 * 关键操作轻触反馈：优先走 Android 原生 performHapticFeedback（尊重系统设置），
 * 浏览器里退回 navigator.vibrate。
 */
export const haptic = (kind: HapticKind = 'tap') => {
  const bridge = (window as unknown as { DSChatNative?: NativeBridge }).DSChatNative
  if (bridge?.haptic) {
    bridge.haptic(kind)
    return
  }
  if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
    navigator.vibrate(kind === 'confirm' ? 14 : 7)
  }
}

/**
 * 档位滑动反馈：每跨过一档只震一次，强度随档位提高。
 * 原生侧用 VibrationEffect 的 amplitude 区分强弱；没有振幅控制时退回系统触感常量。
 */
export const hapticLevel = (level: number, max: number) => {
  const bridge = (window as unknown as { DSChatNative?: NativeBridge }).DSChatNative
  if (bridge?.hapticLevel) {
    bridge.hapticLevel(level, max)
    return
  }
  if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
    const fraction = max > 0 ? Math.min(1, Math.max(0, level / max)) : 0
    navigator.vibrate(Math.round(7 + 14 * fraction))
  }
}
