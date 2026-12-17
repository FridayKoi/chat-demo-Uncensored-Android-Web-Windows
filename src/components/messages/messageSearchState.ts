import { create } from 'zustand'

type MessageSearchState = {
  open: boolean
  sessionId: string | null
  query: string
  activeIndex: number
}

export const useMessageSearch = create<MessageSearchState>(() => ({
  open: false,
  sessionId: null,
  query: '',
  activeIndex: 0,
}))

export const openMessageSearch = (sessionId: string) => {
  useMessageSearch.setState({ open: true, sessionId, query: '', activeIndex: 0 })
}

export const closeMessageSearch = () => {
  useMessageSearch.setState({ open: false, query: '', activeIndex: 0 })
}

export const setMessageSearchQuery = (query: string) => {
  useMessageSearch.setState({ query, activeIndex: 0 })
}

export const setMessageSearchActive = (activeIndex: number) => {
  useMessageSearch.setState({ activeIndex })
}
