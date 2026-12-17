import { streamMessage } from './client.js'
import type { CreateMessageRequest, MessageStreamEvent, MessageUsage } from './types.js'
import type { Provider } from '../settings.js'

/**
 * 一轮搜索里可供主模型使用的资料。
 * snippet 是服务端给出的网页摘要；encrypted_content 客户端无法解密，不参与拼接。
 */
export type SearchSource = {
  title: string
  url: string
  snippet: string
}

export type DeepSeekSearchResult = {
  /** 可以直接合进回复流的搜索块事件；index 已改成不冲突的区间 */
  events: MessageStreamEvent[]
  sources: SearchSource[]
  /** 搜索预取请求的用量，用于会话 token 统计 */
  usage?: MessageUsage
}

/** 主模型提示词里最多带几条结果，避免搜索摘要挤占上下文 */
const MAX_SOURCES = 8
const MAX_SNIPPET = 500
/** 搜索块使用独立索引区间，避免和主模型从 0 开始的 block index 冲突 */
const SEARCH_INDEX_BASE = 1000

const normalizeSmallTalk = (query: string): string =>
  query
    .trim()
    .toLowerCase()
    .replace(/[\s，。！？、,.!?~～'"“”‘’…:：;；]/g, '')

/**
 * 明确的问候/寒暄/感谢不进入搜索决策请求，避免只说“你好”也花一次搜索。
 * 这里只拦非常短、非常明确的句子；其余交给 DeepSeek 搜索决策器判断。
 */
export const isClearlySmallTalk = (query: string): boolean => {
  const normalized = normalizeSmallTalk(query)
  if (!normalized) {
    return true
  }
  return [
    /^(你好|您好|嗨|哈喽|hello|hi|hey)(呀|啊|哦|呢)?$/,
    /^(在吗|在不在)$/,
    /^(谢谢|多谢|感谢|辛苦了|thanks|thankyou)$/,
    /^(晚安|早安|早上好|晚上好|午安|goodnight|goodmorning)$/,
    /^(好的|好吧|可以|行|ok|okay|嗯|嗯嗯|哦|哦哦|哈哈|呵呵)$/,
    /^(最近怎么样|最近好吗|最近如何|最近怎样|在干嘛|干嘛呢|干什么呢|吃了吗|睡了吗)$/,
    /^(好看吗|好看么|漂亮吗|漂亮么|可爱吗|可爱么|帅吗|行吗|可以吗|真的吗|是吗)$/,
  ].some((pattern) => pattern.test(normalized))
}

/**
 * 本地先判断值不值得进入搜索预取。
 * 只有明确要求联网/查询，或问题依赖近期、实时、外部数据时才搜索；
 * 闲聊、图片评价、写作、翻译、代码、常识解释默认不搜索，避免“好看吗”也跑一轮联网。
 */
export const shouldSearchQuery = (query: string): boolean => {
  if (!query.trim() || isClearlySmallTalk(query)) {
    return false
  }
  if (/https?:\/\/|www\./i.test(query)) {
    return true
  }
  const explicit =
    /(搜索一下|搜一下|帮我搜|联网搜|上网搜|查一下|查下|查查|帮我查|查一查|搜一搜)/i
  const live =
    /(最新|最近|今天|今日|实时|刚刚|刚才|本周|这周|本月|这个月|今年|明年|新闻|快讯|发布|上市|更新|版本|进展|动态|价格|售价|金价|油价|股价|汇率|天气|气温|预报|比分|赛况|排名|榜单|政策|公告|通知|发生了什么)/i
  return explicit.test(query) || live.test(query)
}

/**
 * 用 DeepSeek 官方服务商执行一次联网搜索，然后把搜索结果交给当前模型作答。
 *
 * DeepSeek 的 deepseek_web_search 是服务端工具，只有 DeepSeek 的 Messages 端点会执行；
 * OpenAI Chat Completions 不支持这个私有工具，也不支持 OpenAI 的 web_search 服务端
 * 工具（各兼容服务商实现不一）。因此这里先在后台向 DeepSeek 发一轮“只搜索”的请求，
 * 把 web_search_tool_result 抽出来，再把标题/URL/摘要拼进主模型的 system prompt。
 */
export const searchWithDeepSeek = async (
  provider: Provider,
  query: string,
  signal: AbortSignal,
  withThinking = false
): Promise<DeepSeekSearchResult> => {
  const body: CreateMessageRequest = {
    model: provider.model,
    system:
      '你是联网搜索决策器。判断用户查询是否需要联网搜索最新信息。' +
      '需要搜索：新闻、实时数据、价格、天气、近期发布或版本、当前人物或事件、事实核查，' +
      '以及用户明确要求搜索或提供链接的场景。' +
      '不需要搜索：问候、寒暄、感谢、闲聊、情绪表达、评价图片或文字内容、写作、翻译、润色、总结、代码、算法、' +
      '数学和常识解释，除非用户明确要求查最新资料。' +
      '先根据问题思考是否需要搜索，再决定；' +
      '不需要搜索时只输出 NO_SEARCH，不要调用任何工具；' +
      '需要搜索时调用 deepseek_web_search 检索，不要凭记忆回答，完成搜索后停止。',
    messages: [{ role: 'user', content: query }],
    // 思考开关跟当前对话一致：开启时先思考再搜索，界面上会先出现思考块。
    thinking: { type: withThinking ? 'enabled' : 'disabled' },
    ...(withThinking ? { output_config: { effort: 'high' as const } } : {}),
    tools: [
      { type: 'deepseek_web_search', name: 'deepseek_web_search' },
      { type: 'deepseek_read_url', name: 'deepseek_read_url' },
    ],
  }

  const events: MessageStreamEvent[] = []
  const sources: SearchSource[] = []
  const blockIndexes = new Map<number, number>()
  let usage: MessageUsage | undefined
  let searched = false
  let nextIndex = SEARCH_INDEX_BASE

  for await (const event of streamMessage(
    provider.apiKey,
    body,
    signal,
    provider
  )) {
    if (event.type === 'message_delta' && event.usage) {
      usage = event.usage
    }
    if (event.type === 'content_block_start') {
      const block = event.content_block
      const isTool =
        block.type === 'server_tool_use' ||
        block.type === 'web_search_tool_result' ||
        block.type === 'web_fetch_tool_result'
      if (block.type !== 'thinking' && !isTool) {
        // 决策器的 NO_SEARCH/总结正文不进入主回复。
        continue
      }
      if (isTool) {
        searched = true
      }
      const mapped = nextIndex++
      blockIndexes.set(event.index, mapped)
      events.push({ ...event, index: mapped })
      if (block.type === 'web_search_tool_result') {
        for (const item of block.content) {
          if (item.type !== 'web_search_result') {
            continue
          }
          if (sources.length >= MAX_SOURCES) {
            break
          }
          sources.push({
            title: item.title,
            url: item.url,
            snippet: item.snippet.slice(0, MAX_SNIPPET),
          })
        }
      }
      continue
    }
    if (event.type === 'content_block_delta' || event.type === 'content_block_stop') {
      const mapped = blockIndexes.get(event.index)
      if (mapped !== undefined) {
        events.push({ ...event, index: mapped })
      }
    }
  }

  // 没有真正发起搜索时，决策过程的思考也不展示，避免每轮多一段无意义思考。
  // eslint-disable-next-line no-console
  console.info('[search] preflight', { searched, sources: sources.length, withThinking })
  return { events: searched ? events : [], sources, usage }
}

/** 拼进主模型 system prompt 的搜索结果说明。 */
export const searchContextFor = (sources: SearchSource[]): string => {
  if (sources.length === 0) {
    return ''
  }
  const items = sources.map(
    (source, index) =>
      `[${index + 1}] ${source.title}\nURL: ${source.url}\n摘要：${source.snippet}`
  )
  return (
    '以下是本轮通过 DeepSeek 联网搜索得到的资料。请优先依据这些资料回答；' +
    '引用时请写出对应的来源 URL。搜索结果可能不完整，不要编造资料中没有的事实。\n\n' +
    items.join('\n\n')
  )
}
