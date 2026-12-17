import { create } from 'zustand'

type UsageDialogState = {
  open: boolean
  sessionId: string | null
  messageId: string | null
}

export const useUsageDialog = create<UsageDialogState>(() => ({
  open: false,
  sessionId: null,
  messageId: null,
}))

export const openUsageDialog = (sessionId: string, messageId: string) => {
  useUsageDialog.setState({ open: true, sessionId, messageId })
}

export const closeUsageDialog = () => {
  useUsageDialog.setState({ open: false })
}
