const HIGHLIGHT_NAME = 'message-search'
const HIT_CLASS = 'ds-message-search-hit'

const highlights = () => (CSS as unknown as { highlights?: Map<string, unknown> }).highlights

export const clearMessageSearchHighlight = () => {
  highlights()?.delete(HIGHLIGHT_NAME)
  for (const element of document.querySelectorAll(`.${HIT_CLASS}`)) {
    element.classList.remove(HIT_CLASS)
  }
}

/**
 * 在消息 DOM 里找到查询词的各次出现，用 CSS Custom Highlight 高亮（不改 Markdown DOM），
 * 返回当前定位的那一段 Range，便于精确滚到命中行，而不是只把整条消息居中。
 */
export const highlightMessageSearch = (
  root: HTMLElement,
  query: string,
  occurrence: number
): Range | null => {
  clearMessageSearchHighlight()
  const store = highlights()
  const HighlightCtor = (
    window as unknown as { Highlight?: new (...ranges: Range[]) => unknown }
  ).Highlight
  if (!store || !HighlightCtor) {
    return null
  }
  const needle = query.trim().toLowerCase()
  if (!needle) {
    return null
  }
  const ranges: Range[] = []
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      const parent = node.parentElement
      if (!parent || parent.closest('button, svg, script, style')) {
        return NodeFilter.FILTER_REJECT
      }
      return NodeFilter.FILTER_ACCEPT
    },
  })
  let node = walker.nextNode()
  while (node) {
    const textNode = node as Text
    const haystack = textNode.data.toLowerCase()
    let index = haystack.indexOf(needle)
    while (index !== -1) {
      const range = document.createRange()
      range.setStart(textNode, index)
      range.setEnd(textNode, index + needle.length)
      ranges.push(range)
      index = haystack.indexOf(needle, index + needle.length)
    }
    node = walker.nextNode()
  }
  if (ranges.length === 0) {
    return null
  }
  store.set(HIGHLIGHT_NAME, new HighlightCtor(...ranges))
  return ranges[Math.min(occurrence, ranges.length - 1)] ?? null
}
