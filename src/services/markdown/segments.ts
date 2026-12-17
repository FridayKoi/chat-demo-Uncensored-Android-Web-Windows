/**
 * 把流式正文切成可以独立解析的顶层块，供增量 Markdown 渲染使用。
 *
 * 只在代码围栏和 `$$` 数学块之外的空行处切分，因此每个片段都是自包含的
 * Markdown 文档；同一段文本在后续更新中保持不变时可以直接复用上一次的 AST。
 * 松散列表（列表项之间有空行）和缩进续行不切分，避免列表被拆成多个。
 */

type Line = { text: string; start: number; end: number }

const FENCE = /^[ \t]*([`~])\1{2,}/
const LIST_ITEM = /^[ \t]*(?:[-+*]|\d{1,9}[.)])[ \t]+/

const isBlank = (line: Line) => line.text.trim() === ''

const lineIndent = (text: string) => text.length - text.trimStart().length

/** 围栏起始行：记录字符与长度；用反引号/波浪号中任意一种即可关闭 */
const fenceOf = (text: string) => {
  const match = FENCE.exec(text)
  return match ? { char: match[1], length: match[0].trim().length } : null
}

/** 关闭围栏：同样的字符，长度不小于起始围栏，且除空白外没有其它内容 */
const closesFence = (text: string, fence: { char: string; length: number }) =>
  new RegExp(`^[ \\t]*${fence.char}{${fence.length},}[ \\t]*$`).test(text)

/** `$$` 出现奇数次时切换块级数学状态（忽略行内代码等复杂情况，只用于避免切分） */
const togglesMath = (text: string) => {
  const matches = text.match(/\$\$/g)
  return Boolean(matches && matches.length % 2 === 1)
}

export const splitMarkdownSegments = (input: string): string[] => {
  if (!input) {
    return []
  }
  const lines: Line[] = []
  let start = 0
  for (let index = 0; index <= input.length; index += 1) {
    if (index === input.length || input.charCodeAt(index) === 10) {
      const end = index > start && input.charCodeAt(index - 1) === 13 ? index - 1 : index
      lines.push({ text: input.slice(start, end), start, end: index + 1 })
      start = index + 1
    }
  }

  const boundaries: number[] = []
  let fence: { char: string; length: number } | null = null
  let math = false

  const previousNonBlank = (index: number) => {
    for (let cursor = index - 1; cursor >= 0; cursor -= 1) {
      if (!isBlank(lines[cursor])) {
        return lines[cursor]
      }
    }
    return null
  }
  const nextNonBlank = (index: number) => {
    for (let cursor = index + 1; cursor < lines.length; cursor += 1) {
      if (!isBlank(lines[cursor])) {
        return lines[cursor]
      }
    }
    return null
  }

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index]
    if (fence) {
      if (closesFence(line.text, fence)) {
        fence = null
      }
      continue
    }
    if (math) {
      if (togglesMath(line.text)) {
        math = false
      }
      continue
    }
    const opened = fenceOf(line.text)
    if (opened) {
      fence = opened
      continue
    }
    if (togglesMath(line.text)) {
      math = true
      continue
    }
    if (!isBlank(line)) {
      continue
    }
    const before = previousNonBlank(index)
    const after = nextNonBlank(index)
    if (!before || !after) {
      continue
    }
    // 松散列表：空行两边都还是列表项时保持整段，渲染时列表不重新计数。
    if (LIST_ITEM.test(before.text) && LIST_ITEM.test(after.text)) {
      continue
    }
    // 空行后的缩进行属于上一个块的续行（列表项的后续段落/嵌套内容）。
    if (lineIndent(after.text) > 0) {
      continue
    }
    boundaries.push(line.start)
  }

  const segments: string[] = []
  let cursor = 0
  for (const boundary of boundaries) {
    const segment = input.slice(cursor, boundary)
    if (segment.trim()) {
      segments.push(segment)
    }
    cursor = boundary
  }
  const tail = input.slice(cursor)
  if (tail.trim()) {
    segments.push(tail)
  }
  return segments
}
