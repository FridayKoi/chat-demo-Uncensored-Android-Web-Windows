import { useEffect, useRef, useState } from 'react'

/** 同时保留的待淡入片段数；更早的片段并回稳定文本，现场 span 数量保持常量 */
const MAX_FADE_CHUNKS = 8

type Cache = {
  source: string
  settled: string
  live: { key: number; text: string }[]
  nextKey: { current: number }
}

/**
 * 代码块/纯文本的流式渐显：新增片段单独包一层 span 播 opacity 动画，
 * 更早的片段并回一段普通文本，避免代码越来越长时 span 无限增长。
 * 由使用方保证只在 loading 期间挂载；结束后换成正常渲染即可。
 */
export const StreamFadeText = ({ text }: { text: string }) => {
  const cacheRef = useRef<Cache | null>(null)
  const [, bump] = useState(0)
  useEffect(() => {
    // 代码块停止增长后把残留的动画 span 并回普通文本；否则每条已完成代码都会留下 8 个。
    const timer = window.setTimeout(() => {
      const cache = cacheRef.current
      if (!cache || cache.live.length === 0) {
        return
      }
      cache.settled += cache.live.map((chunk) => chunk.text).join('')
      cache.live = []
      bump((value) => value + 1)
    }, 240)
    return () => window.clearTimeout(timer)
  }, [text])

  let cache = cacheRef.current
  if (!cache || !text.startsWith(cache.source)) {
    cache = { source: text, settled: text, live: [], nextKey: { current: 0 } }
    cacheRef.current = cache
  } else if (text !== cache.source) {
    cache.live.push({ key: cache.nextKey.current++, text: text.slice(cache.source.length) })
    while (cache.live.length > MAX_FADE_CHUNKS) {
      const shifted = cache.live.shift()
      if (shifted) {
        cache.settled += shifted.text
      }
    }
    cache.source = text
  }
  return (
    <>
      {cache.settled}
      {cache.live.map((chunk) => (
        <span key={chunk.key} className="ds-stream-fade">
          {chunk.text}
        </span>
      ))}
    </>
  )
}
