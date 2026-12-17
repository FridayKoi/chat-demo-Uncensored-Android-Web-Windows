import {
  createContext,
  createElement,
  memo,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import clsx from 'clsx'
import type {
  BlockContent,
  DefinitionContent,
  List as ListNode,
  PhrasingContent,
  Root,
  Table as TableNode,
} from 'mdast'
import { CitationLink } from '../search/CitationLink.js'
import { CodeBlock } from './CodeBlock.js'
import { ImageAsLink, Link } from './Link.js'
import { InlineMath, MathBlock } from './MathFormula.js'

/** 当前 Markdown 是否处于流式生成；文字增量据此做渐显 */
const MarkdownStreamingContext = createContext(false)

const Html = memo(function Html({ value }: { value: string }) {
  if (/^<br\s*\/?>$/i.test(value)) {
    return <br />
  }
  return <span className="ds-markdown-html">{value}</span>
})

const List = memo(function List({ node, loading }: { node: ListNode; loading: boolean }) {
  const ListTag = node.ordered ? 'ol' : 'ul'
  return (
    <ListTag start={node.ordered ? node.start || undefined : undefined}>
      {node.children.map((child, index) => {
        // GFM: task item 的 checked 为 boolean；普通 listItem 为 null
        const checked = child.checked
        const isTaskItem = typeof checked === 'boolean'
        return (
          <li key={index} className={isTaskItem ? 'ds-markdown-task-list-item' : undefined}>
            {isTaskItem ? (
              // □ U+25A1 / ☑ U+2611
              <span className="ds-markdown-task-checkbox">{checked ? '☑  ' : '□  '}</span>
            ) : null}
            <MarkdownBlockContentOrDefinitionContent nodes={child.children} loading={loading} />
          </li>
        )
      })}
    </ListTag>
  )
})

const Table = memo(function Table({ node }: { node: TableNode }) {
  const columnCount = node.children[0]?.children.length
  return (
    <div className="markdown-table-wrapper">
      <table>
        {node.children[0] ? (
          <thead>
            <tr>
              {node.children[0].children.map((cell, cellIndex) => {
                return (
                  <th key={cellIndex}>
                    <MarkdownPhrasingContent nodes={cell.children} />
                  </th>
                )
              })}
            </tr>
          </thead>
        ) : null}
        {node.children[1] ? (
          <tbody>
            {node.children.slice(1).map((row, rowIndex) => {
              const curColumnCount = row.children.length || 0
              return (
                <tr key={rowIndex}>
                  {row.children.map((cell, cellIndex) => {
                    return (
                      <td key={cellIndex}>
                        <MarkdownPhrasingContent nodes={cell.children} />
                      </td>
                    )
                  })}
                  {/* 补齐到列数 */}
                  {Array.from({ length: columnCount - curColumnCount }).map((_, idx) => (
                    <td key={`ptd_${idx}`} />
                  ))}
                </tr>
              )
            })}
          </tbody>
        ) : null}
      </table>
    </div>
  )
})

const MarkdownPhrasingContent = memo(function MarkdownPhrasingContent({
  nodes,
}: {
  nodes: PhrasingContent[]
}) {
  return (
    <>
      {nodes.map((node, index) => {
        return <MarkdownPhrasingContentItem key={index} node={node} />
      })}
    </>
  )
})

const MarkdownPhrasingContentItem = memo(function MarkdownPhrasingContentItem({
  node,
}: {
  node: PhrasingContent
}) {
  switch (node.type) {
    case 'inlineMath':
      return <InlineMath value={node.value} />
    case 'break':
      return <br />
    case 'emphasis':
      return (
        <em>
          <MarkdownPhrasingContent nodes={node.children} />
        </em>
      )
    case 'image':
      return <ImageAsLink node={node} />
    case 'html':
      return <Html value={node.value} />
    case 'inlineCode':
      return <code>{node.value}</code>
    case 'link':
      return (
        <Link node={node}>
          <MarkdownPhrasingContent nodes={node.children} />
        </Link>
      )
    case 'strong':
      return (
        <strong>
          <MarkdownPhrasingContent nodes={node.children} />
        </strong>
      )
    case 'text':
      return <TextContent>{node.value}</TextContent>
    case 'citation':
      return <CitationLink source={node.source} />
    default:
      // 删除线、脚注、引用式链接已在解析时换成文本
      return null
  }
})

/** 按 \n 拆行插 <br>：源文每个换行（含软换行）都渲染为视觉换行 */
const buildPlainText = (text: string, nextKey: { current: number }): ReactNode[] => {
  const result: ReactNode[] = []
  const lines = text.split(/\r?\n/)
  lines.forEach((line, index) => {
    result.push(<span key={nextKey.current++}>{line}</span>)
    if (index < lines.length - 1) {
      result.push(<br key={nextKey.current++} />)
    }
  })
  return result
}

/** 同时保留的待淡入片段数；更早的片段并回稳定文本，现场 span 数量保持常量 */
const MAX_FADE_CHUNKS = 8

type FadeChunk = { key: number; text: string }
type StreamLine = { settled: string; live: FadeChunk[]; br: boolean }
type StreamTextCache = {
  source: string
  lines: StreamLine[]
  nextKey: { current: number }
}

const initialLines = (text: string): StreamLine[] => {
  const lines = text.split(/\r?\n/)
  return lines.map((line, index) => ({
    settled: line,
    live: [],
    br: index < lines.length - 1,
  }))
}

const renderStreamLines = (lines: StreamLine[]): ReactNode[] => {
  const result: ReactNode[] = []
  lines.forEach((line, index) => {
    result.push(<span key={`s${index}`}>{line.settled}</span>)
    for (const chunk of line.live) {
      result.push(
        <span key={`c${chunk.key}`} className="ds-stream-fade">
          {chunk.text}
        </span>
      )
    }
    if (line.br) {
      result.push(<br key={`b${index}`} />)
    }
  })
  return result
}

// 按 \n 拆行插 <br>：源文每个换行（含软换行）都渲染为视觉换行
const TextContent = memo(function TextContent({ children }: { children: string }) {
  const streaming = useContext(MarkdownStreamingContext)
  const cacheRef = useRef<StreamTextCache | null>(null)
  /** 段落停止增长后再并回稳定文本，避免已完成段落永久保留十几个动画 span。 */
  const [, bump] = useState(0)
  useEffect(() => {
    if (!streaming) {
      return
    }
    const timer = window.setTimeout(() => {
      const cache = cacheRef.current
      if (!cache) {
        return
      }
      let changed = false
      for (const line of cache.lines) {
        if (line.live.length > 0) {
          line.settled += line.live.map((chunk) => chunk.text).join('')
          line.live = []
          changed = true
        }
      }
      if (changed) {
        bump((value) => value + 1)
      }
    }, 240)
    return () => window.clearTimeout(timer)
  }, [children, streaming])

  if (!streaming) {
    cacheRef.current = null
    return buildPlainText(children, { current: 0 })
  }

  let cache = cacheRef.current
  if (!cache || !children.startsWith(cache.source)) {
    // 首次出现或内容被整体替换：已有文字直接显示，后续增量才渐显。
    cache = { source: children, lines: initialLines(children), nextKey: { current: 0 } }
    cacheRef.current = cache
    return renderStreamLines(cache.lines)
  }
  if (children !== cache.source) {
    const delta = children.slice(cache.source.length)
    let line = cache.lines[cache.lines.length - 1]
    for (const piece of delta.split(/(\r?\n)/)) {
      if (!piece) {
        continue
      }
      if (piece === '\n' || piece === '\r\n') {
        line.br = true
        line = { settled: '', live: [], br: false }
        cache.lines.push(line)
      } else {
        line.live.push({ key: cache.nextKey.current++, text: piece })
        // 只让最新的 16 段保持独立，更早的并入稳定文本；span 不会越积越多。
        while (line.live.length > MAX_FADE_CHUNKS) {
          const shifted = line.live.shift()
          if (shifted) {
            line.settled += shifted.text
          }
        }
      }
    }
    cache.source = children
  }
  return renderStreamLines(cache.lines)
})

const MarkdownBlockContentOrDefinitionContent = memo(
  function MarkdownBlockContentOrDefinitionContent({
    nodes,
    loading,
  }: {
    nodes: Array<BlockContent | DefinitionContent>
    loading: boolean
  }) {
    return nodes.map((node, index) => {
      switch (node.type) {
        case 'math':
          return <MathBlock key={index} value={node.value} />
        case 'thematicBreak':
          return <hr key={index} />
        case 'blockquote':
          return (
            <blockquote key={index}>
              <MarkdownBlockContentOrDefinitionContent nodes={node.children} loading={loading} />
            </blockquote>
          )
        case 'html':
          return <Html key={index} value={node.value} />
        case 'heading':
          return node.children.length === 0
            ? null
            : createElement(
                `h${node.depth}`,
                { key: index },
                <MarkdownPhrasingContent nodes={node.children} />
              )
        case 'paragraph':
          return (
            <p key={index} className="ds-markdown-paragraph">
              <MarkdownPhrasingContent nodes={node.children} />
            </p>
          )
        case 'code':
          return (
            <CodeBlock
              key={index}
              code={node.value}
              infostring={node.lang || 'text'}
              loading={loading}
            />
          )
        case 'table':
          return <Table node={node} key={index} />
        case 'list':
          return <List key={index} node={node} loading={loading} />
        default:
          // 脚注与定义已在解析时换成段落
          return null
      }
    })
  }
)

/** 单个顶层块的渲染；AST 不变时直接跳过，流式更新只重绘正在增长的块。 */
export const MarkdownBlock = memo(function MarkdownBlock({
  ast,
  loading,
}: {
  ast: Root
  loading: boolean
}) {
  return (
    <MarkdownBlockContentOrDefinitionContent
      nodes={ast.children as Array<BlockContent | DefinitionContent>}
      loading={loading}
    />
  )
})

/**
 * 把多个独立解析的块按顺序放进同一个 Markdown 容器，保持原有块间距与兄弟选择器。
 * 流式增长后的贴底交给消息列表的 ResizeObserver：这里不再在 layoutEffect 里
 * 同步读 scrollHeight，避免每帧多一次强制布局。
 */
export const MarkdownDocument = memo(function MarkdownDocument({
  blocks,
  className,
  loading = false,
}: {
  blocks: Root[]
  className?: string
  loading?: boolean
}) {
  return (
    <MarkdownStreamingContext.Provider value={loading}>
      <div className={clsx('ds-markdown', className)}>
        {blocks.map((ast, index) => (
          <MarkdownBlock key={index} ast={ast} loading={loading} />
        ))}
      </div>
    </MarkdownStreamingContext.Provider>
  )
})

export const MarkdownAstRenderer = memo(function MarkdownAstRenderer({
  ast,
  onUpdate,
  className,
  loading = false,
}: {
  ast: Root
  className?: string
  loading?: boolean
  /**
   * layoutEffect 之后触发 -> 进行页面滚动
   */
  onUpdate: () => void
}) {
  const onUpdateRef = useRef<() => void>(() => 0)
  onUpdateRef.current = onUpdate
  useLayoutEffect(() => {
    onUpdateRef.current()
  }, [ast.children])

  return useMemo(
    () => (
      <div className={clsx('ds-markdown', className)}>
        {/* 解析器在根节点下产出块级内容。 */}
        <MarkdownBlockContentOrDefinitionContent
          nodes={ast.children as Array<BlockContent | DefinitionContent>}
          loading={loading}
        />
      </div>
    ),
    [className, ast.children, loading]
  )
})
