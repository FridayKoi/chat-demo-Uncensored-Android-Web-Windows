import { create } from 'zustand'

/** 输入框上方的模型快速切换面板；sessionId 为 null 表示新对话草稿。 */
type ModelPickerState = {
  open: boolean
  sessionId: string | null
}

export const useModelPicker = create<ModelPickerState>(() => ({
  open: false,
  sessionId: null,
}))

export const openModelPicker = (sessionId: string | null) => {
  useModelPicker.setState({ open: true, sessionId })
}

export const closeModelPicker = () => {
  useModelPicker.setState({ open: false, sessionId: null })
}
