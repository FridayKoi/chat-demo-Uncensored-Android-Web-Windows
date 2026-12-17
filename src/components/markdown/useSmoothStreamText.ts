import { useEffect, useRef, useState } from 'react'

/** 两次显现之间的最小间隔：对齐 60fps，避免 120Hz 上每帧都触发一次 Markdown 重绘 */
const MIN_INTERVAL = 16
/** 目标内容领先显示内容时，用多少帧追上；越大越平滑，但显示延迟越高 */
const CATCH_UP_FRAMES = 14
/** 正文超过这个长度后保留一点“库存”，用少量显示延迟换取跨过网络空档时不断流 */
const RESERVE_AFTER = 160
const RESERVE_CHARS = 12

/**
 * 流式正文平滑显现：
 * 网络到达的增量是一段一段的（可能一次几十个字符），直接塞进 Markdown 会整段跳字。
 * 这里把“已到达的目标文本”和“屏幕上已显示的文本”分开，按动画帧逐字补上，
 * 落后越多每帧补得越多，既不打乱 Markdown 增量解析，也不会产生明显延迟。
 * 流式结束后立即显示完整内容，避免最后一个字被动画拖住。
 */
export const useSmoothStreamText = (content: string, streaming: boolean) => {
  const [output, setOutput] = useState(content)
  const outputRef = useRef(content)
  const targetRef = useRef(content)
  const lastAtRef = useRef(0)
  targetRef.current = content

  // 内容被整体替换（重新生成、切换分支）时直接重置，避免从旧文本前缀继续。
  useEffect(() => {
    if (!content.startsWith(outputRef.current)) {
      outputRef.current = content
      setOutput(content)
    }
  }, [content])

  useEffect(() => {
    if (!streaming) {
      outputRef.current = content
      setOutput(content)
    }
  }, [streaming, content])

  useEffect(() => {
    if (!streaming) {
      return
    }
    let frame = 0
    const tick = (now: number) => {
      const target = targetRef.current
      const current = outputRef.current
      if (now - lastAtRef.current >= MIN_INTERVAL) {
        const backlog = target.length - current.length
        // 真实服务商一次可能送来几十个字符，随后短暂停顿；留一点库存能把这些突发摊平，
        // 短回答不保留，避免开头迟迟不显示。
        const reserve = target.length >= RESERVE_AFTER ? RESERVE_CHARS : 0
        const drainable = backlog - reserve
        if (drainable > 0) {
          const step = Math.max(1, Math.ceil(drainable / CATCH_UP_FRAMES))
          const next = target.slice(0, current.length + step)
          outputRef.current = next
          lastAtRef.current = now
          setOutput(next)
        }
      }
      frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [streaming])

  return streaming ? output : content
}
