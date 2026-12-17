import { memo, useMemo, useRef } from 'react'
import type { Root } from 'mdast'
import type { Source } from '../../services/chat/view.js'
import { toMdAst } from '../../services/markdown/parse.js'
import { splitMarkdownSegments } from '../../services/markdown/segments.js'
import { MarkdownDocument } from './MarkdownAstRenderer.js'
import { useSmoothStreamText } from './useSmoothStreamText.js'
import './markdown.css'
import './highlight.css'

/**
 * 渲染链路：节流 → 切块 → 只解析新增/变化的块 → 渲染。
 * 流式长回答里，已完成的段落保持同一份 AST 和同一个 React 子树，
 * 每次增量只重绘正在增长的最后一个块。
 * 传入 sources 时把正文里的 [citation:N] 渲染为角标。
 */
export const Markdown = memo(function Markdown({
  content,
  loading,
  cacheKey,
  className,
  disableLink,
  sources,
}: {
  content: string
  loading: boolean
  cacheKey: string
  className?: string
  disableLink: boolean
  sources?: Source[]
}) {
  // 网络增量先进入平滑缓冲，再按帧铺开；Markdown 只解析屏幕上真正显示出来的文本。
  const smoothMarkdown = useSmoothStreamText(content, loading)
  const cacheRef = useRef(new Map<string, Root>())
  const sourcesRef = useRef(sources)
  const blocks = useMemo(() => {
    // 来源或链接策略变了，旧 AST 里的 citation/link 不能复用。
    if (sourcesRef.current !== sources) {
      cacheRef.current.clear()
      sourcesRef.current = sources
    }
    const cache = cacheRef.current
    const next = new Map<string, Root>()
    const result = splitMarkdownSegments(smoothMarkdown).map((segment) => {
      let ast = cache.get(segment)
      if (!ast) {
        ast = toMdAst(segment, { sources, disableLink })
      }
      next.set(segment, ast)
      return ast
    })
    // 只保留当前正文仍存在的块，避免长回答反复增长时缓存无限扩大。
    cacheRef.current = next
    return result
  }, [smoothMarkdown, sources, disableLink])
  if (blocks.length === 0) {
    return null
  }
  return (
    <MarkdownDocument key={cacheKey} className={className} blocks={blocks} loading={loading} />
  )
})
