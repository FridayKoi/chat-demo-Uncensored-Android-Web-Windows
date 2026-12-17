import { create } from 'zustand'

/** 系统提示词选择器：可针对已有会话，也可针对尚未创建的新对话。 */
type SessionPromptState = {
  visible: boolean
  /** null 表示新对话（还没有会话 id） */
  sessionId: string | null
  open: (sessionId: string | null) => void
  close: () => void
}

export const useSessionPrompt = create<SessionPromptState>((set) => ({
  visible: false,
  sessionId: null,
  open: (sessionId) => set({ visible: true, sessionId }),
  close: () => set({ visible: false, sessionId: null }),
}))

export const openSessionPrompt = (sessionId: string) =>
  useSessionPrompt.getState().open(sessionId)
export const openNewChatPrompt = () => useSessionPrompt.getState().open(null)
export const closeSessionPrompt = () => useSessionPrompt.getState().close()
