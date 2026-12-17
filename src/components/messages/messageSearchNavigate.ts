/** 会话内搜索的定位入口：MessageSearch 只负责查询，滚动交给持有消息列表的 MessageList。 */
export type MessageSearchTarget = {
  messageId: string
  /** 命中词在该消息里的第几次出现（从 0 开始） */
  occurrence: number
  query: string
}

type Handler = (target: MessageSearchTarget) => void

let handler: Handler | null = null
let cancelHandler: (() => void) | null = null

export const registerMessageSearchNavigate = (next: Handler | null, cancel?: () => void) => {
  handler = next
  cancelHandler = cancel ?? null
}

export const cancelMessageSearchNavigation = () => {
  cancelHandler?.()
}

export const navigateMessageSearch = (target: MessageSearchTarget) => {
  handler?.(target)
}
