import { createContext, useContext } from 'react'

export type ScrollState = {
  /** 自动跟随模式下滚到底部；用户上滑后不强制拉回 */
  scrollToBottom: () => void
  /** 无条件滚到底部并恢复自动跟随（输入框“回到最新”按钮） */
  forceScrollToBottom: () => void
  /** 当前是否在底部附近 */
  atBottom: boolean
}

const DEFAULT: ScrollState = {
  scrollToBottom: () => {},
  forceScrollToBottom: () => {},
  atBottom: true,
}

/** 消息列表向输入框提供“回到最新”入口 */
export const ScrollToBottomContext = createContext<ScrollState>(DEFAULT)

export const useScrollState = () => useContext(ScrollToBottomContext)
