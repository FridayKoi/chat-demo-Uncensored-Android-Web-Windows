import { translate, type TranslationMessage } from '../../i18n/index.js'
import {
  getActiveProvider,
  getApiBase,
  getProtocol,
  isOpenAIProtocol,
  messagesUrlFor,
  responsesUrlFor,
  type OpenAIWireApi,
  type Provider,
  type ProviderProtocol,
} from '../settings.js'
import { resizeUploadImage } from '../../utils/resizeUploadImage.js'
import { nativeFetch } from './nativeHttp.js'
import {
  applyExtraBody,
  applyReasoningFields,
  hasReasoningFallback,
  markReasoningFallback,
} from './reasoning.js'
import { readMessageEvent } from './parseEvent.js'
import { readServerSentEvents } from './sse.js'
import type {
  ApiErrorBody,
  CreateMessageRequest,
  FileObject,
  FilePurpose,
  MessageStreamEvent,
  OpenAIFilePayloadMap,
  StopReason,
} from './types.js'

/** 引用 Files API 上传的图片、调用 Anthropic 兼容 Files API 时必须携带 */
const FILES_BETA = 'files-api-2025-04-14'

const testProvider = (
  apiBase: string,
  protocol: ProviderProtocol,
  apiKey = '',
  model = ''
): Provider => ({ id: 'test', name: 'test', protocol, apiBase, apiKey, model })

export type ApiErrorKind =
  /** 非 2xx 响应 */
  | 'http'
  /** 流中返回的错误帧（如等待生成超时），随后连接关闭 */
  | 'stream'
  /** 请求没有到达服务端（断网、跨域被拦截等） */
  | 'network'
  /** 流在 message_stop 之前结束 */
  | 'interrupted'
  /** 响应不符合协议（如非 SSE 响应） */
  | 'protocol'

export class ApiError extends Error {
  readonly localMessage?: TranslationMessage

  constructor(
    readonly kind: ApiErrorKind,
    message: string | TranslationMessage,
    readonly status?: number,
    /** 服务端 error.code，如 RateLimitExceeded */
    readonly code?: string,
    /** 服务端 error.type，如 rate_limit_error */
    readonly type?: string,
    /** 原始响应体，便于排查服务商私有错误 */
    readonly raw?: string
  ) {
    super(typeof message === 'string' ? message : translate(message.key, message.params))
    this.name = 'ApiError'
    this.localMessage = typeof message === 'string' ? undefined : message
  }
}

const isErrorBody = (value: unknown): value is ApiErrorBody =>
  typeof value === 'object' &&
  value !== null &&
  'error' in value &&
  typeof (value as ApiErrorBody).error?.message === 'string'

const readErrorResponse = async (
  response: Response,
  kind: 'http' | 'protocol' = 'http',
  fallback = response.statusText
): Promise<ApiError> => {
  const text = await response.text().catch(() => '')
  let message = text || fallback
  let code: string | undefined
  let type: string | undefined
  try {
    const body: unknown = JSON.parse(text)
    if (isErrorBody(body)) {
      message = body.error.message
      code = body.error.code ?? undefined
      type = body.error.type ?? undefined
    }
  } catch {
    // 非 JSON 响应体直接展示原文
  }
  return new ApiError(kind, message, response.status, code, type, text || undefined)
}

/**
 * 发请求。native=true 时走 Android 原生 HTTP 桥（OkHttp/HttpURLConnection），
 * 不经过 WebView 的 CORS 检查，用于会拦截 Authorization 预检的 OpenAI 兼容服务商。
 * 桌面壳（Electron preload 设置 DSCHAT_DESKTOP）同样存在 DSChatHttp 桥：
 * 所有请求都交给主进程（Node fetch），彻底绕开浏览器 CORS。
 */
export const request = async (
  url: string,
  init: RequestInit,
  native = false
): Promise<Response> => {
  let response: Response
  try {
    const desktop =
      typeof window !== 'undefined' &&
      (window as Window & { DSCHAT_DESKTOP?: boolean }).DSCHAT_DESKTOP === true
    response = native || desktop ? await nativeFetch(url, init) : await fetch(url, init)
  } catch (error) {
    if (init.signal?.aborted) {
      throw error
    }
    throw new ApiError('network', error instanceof Error ? error.message : String(error))
  }
  if (!response.ok) {
    throw await readErrorResponse(response)
  }
  return response
}

const anthropicHeaders = (apiKey: string, beta: boolean): Record<string, string> => ({
  // DeepSeek 兼容接口的鉴权方式，也可使用 Authorization: Bearer。
  'x-api-key': apiKey,
  // 通用 Anthropic 接口要求该头；DeepSeek 兼容端点会忽略未知/标准头。
  'anthropic-version': '2023-06-01',
  // Files API 和通过 file_id 引用图片时必传；纯文本聊天无需携带。
  ...(beta ? { 'anthropic-beta': FILES_BETA } : {}),
})

/**
 * OpenAI 协议自动兼容 Chat Completions 与 Responses（Codex）：
 * 记住已经确认只支持 /responses 的「基址 + 模型」，后续请求直接走 Responses，
 * 不再每次先撞一次 /chat/completions 404。
 */
const responsesEndpoints = new Set<string>()

const responsesEndpointKey = (provider: Provider): string =>
  `${provider.apiBase.replace(/\/+$/, '')}|${provider.model.trim()}`

/** /chat/completions 明确返回“只支持 Responses / 不支持 Chat Completions”时可回退。 */
const isResponsesUnsupportedError = (error: unknown): boolean => {
  if (!(error instanceof ApiError)) {
    return false
  }
  const text = `${error.code ?? ''} ${error.message} ${error.raw ?? ''}`.toLowerCase()
  if (text.includes('unsupported_endpoint')) {
    return true
  }
  if (!text.includes('responses')) {
    return false
  }
  return /(chat ?completions|not support|unsupported|only support|只支持|不支持|codex)/.test(
    text
  )
}

/** 请求 400/422 且明确指向思考参数不被支持时可去掉该字段重试一次。 */
const isUnsupportedReasoningError = (error: unknown): boolean => {
  if (!(error instanceof ApiError)) {
    return false
  }
  if (error.status !== 400 && error.status !== 422) {
    return false
  }
  const text = `${error.code ?? ''} ${error.message} ${error.raw ?? ''}`.toLowerCase()
  if (!/(reasoning_effort|enable_thinking|reasoning|thinking|chat_template_kwargs)/.test(text)) {
    return false
  }
  return /(unsupported|unknown|unrecognized|not support|not allowed|invalid|unexpected|extra inputs|不支持|未知|多余)/.test(
    text
  )
}

/**
 * Responses 协议（尤其 Codex 中转）通常只接受 stream: true；收到首个 SSE 事件
 * 就说明鉴权、地址和模型都通过，立即断开，不等模型把话说完。
 */
const testResponsesConnection = async (
  apiKey: string,
  provider: Provider,
  model: string,
  signal?: AbortSignal
): Promise<void> => {
  const body: CreateMessageRequest = {
    model,
    system: '',
    messages: [{ role: 'user', content: 'hi' }],
    thinking: { type: 'disabled' },
    tools: [],
  }
  const controller = signal ?? new AbortController().signal
  for await (const event of streamOpenAIResponsesMessage(apiKey, body, controller, provider)) {
    if (
      event.type === 'message_start' ||
      event.type === 'content_block_start' ||
      event.type === 'content_block_delta'
    ) {
      break
    }
  }
}

/**
 * 用一条最小的非流式 chat 请求测试服务商，和实际聊天走同一个端点。
 * 不用 GET /models：不少兼容服务商（火山方舟 Coding Plan 等）没有可用的
 * /models 路径；OpenAI 协议走原生桥，避免服务商 CORS 不允许 Authorization 时
 * 浏览器层直接 Failed to fetch。若 /chat/completions 返回“只支持 Responses”，
 * 自动改用 /responses 再测一次。
 */
export const testProviderConnection = async (
  apiKey: string,
  apiBase: string,
  protocol: ProviderProtocol,
  model: string,
  openaiApi: OpenAIWireApi = 'chat',
  signal?: AbortSignal
): Promise<void> => {
  const provider: Provider = {
    ...testProvider(apiBase, protocol, apiKey, model),
    openaiApi,
  }
  if (isOpenAIProtocol(protocol)) {
    if (openaiApi === 'responses' || responsesEndpoints.has(responsesEndpointKey(provider))) {
      await testResponsesConnection(apiKey, provider, model, signal)
      return
    }
    const chatBody = {
      model,
      messages: [{ role: 'user', content: 'hi' }],
      max_tokens: 64,
      stream: false,
    }
    try {
      const response = await request(
        messagesUrlFor(provider),
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
          body: JSON.stringify(chatBody),
          signal,
        },
        true
      )
      await response.text()
      return
    } catch (error) {
      if (!isResponsesUnsupportedError(error)) {
        throw error
      }
      await testResponsesConnection(apiKey, provider, model, signal)
      responsesEndpoints.add(responsesEndpointKey(provider))
      return
    }
  }
  const body = {
    model,
    max_tokens: 64,
    messages: [{ role: 'user', content: [{ type: 'text', text: 'hi' }] }],
  }
  const response = await request(
    messagesUrlFor(provider),
    {
      method: 'POST',
      headers: { ...anthropicHeaders(apiKey, false), 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal,
    },
    false
  )
  await response.text()
}

/**
 * POST /anthropic/v1/files 上传附件（不设过期时间，会话里的历史附件一直可用）。
 * purpose 为 null 时不传该字段（图片）；purpose 必须排在 file 之前。
 */
export const uploadFile = async (
  apiKey: string,
  file: File,
  purpose: FilePurpose | null,
  signal?: AbortSignal
): Promise<FileObject> => {
  if (isOpenAIProtocol(getProtocol())) {
    throw new ApiError('protocol', 'OpenAI 协议暂不支持附件上传')
  }
  const form = new FormData()
  if (purpose) {
    form.append('purpose', purpose)
  }
  form.append('file', purpose === null ? await resizeUploadImage(file, signal) : file)
  const response = await request(`${getApiBase().replace(/\/+$/, '')}/files`, {
    method: 'POST',
    headers: anthropicHeaders(apiKey, true),
    body: form,
    signal,
  })
  return (await response.json()) as FileObject
}

/** DELETE /files/{file_id}（DeepSeek 兼容 Files API） */
export const deleteFile = async (apiKey: string, fileId: string): Promise<void> => {
  if (isOpenAIProtocol(getProtocol())) {
    return
  }
  await request(`${getApiBase().replace(/\/+$/, '')}/files/${encodeURIComponent(fileId)}`, {
    method: 'DELETE',
    headers: anthropicHeaders(apiKey, true),
  })
}

const hasFile = (body: CreateMessageRequest) =>
  body.messages.some(
    (message) =>
      typeof message.content !== 'string' &&
      message.content.some((block) => block.type === 'image' || block.type === 'document')
  )

/**
 * POST /anthropic/v1/messages（stream: true），逐个产出流式事件，收到 message_stop 时结束。
 * ping、保活注释与无法解析的内容不产出；中止请求时抛出 signal 的 AbortError。
 */
export async function* streamMessage(
  apiKey: string,
  body: CreateMessageRequest,
  signal: AbortSignal,
  /** 指定服务商时忽略当前选中的服务商，用于 DeepSeek 搜索代理等后台请求 */
  providerOverride?: Provider,
  /** OpenAI 协议：本地附件编码结果，按 file_id 索引 */
  openAIFiles?: OpenAIFilePayloadMap
): AsyncGenerator<MessageStreamEvent> {
  const provider =
    providerOverride ??
    getActiveProvider() ??
    testProvider(getApiBase(), getProtocol(), apiKey, body.model)
  if (provider.protocol === 'openai') {
    yield* streamOpenAIMessageWithFallback(apiKey, body, signal, provider, openAIFiles)
    return
  }
  const response = await request(messagesUrlFor(provider), {
    method: 'POST',
    headers: {
      ...anthropicHeaders(apiKey, hasFile(body)),
      'Content-Type': 'application/json',
      Accept: 'text/event-stream',
    },
    body: JSON.stringify({ ...body, stream: true }),
    signal,
  })
  const contentType = response.headers.get('Content-Type') ?? ''
  if (!response.body || !contentType.includes('text/event-stream')) {
    throw await readErrorResponse(response, 'protocol', '')
  }
  for await (const { event: eventName, data } of readServerSentEvents(response.body, signal)) {
    let payload: unknown
    try {
      payload = JSON.parse(data)
    } catch {
      if (eventName !== 'error') {
        continue
      }
    }
    if (isErrorBody(payload)) {
      throw new ApiError(
        'stream',
        payload.error.message,
        undefined,
        payload.error.code ?? undefined,
        payload.error.type ?? undefined,
        data
      )
    }
    if (eventName === 'error') {
      throw new ApiError('stream', data)
    }
    const event = readMessageEvent(payload)
    if (!event) {
      continue
    }
    yield event
    if (event.type === 'message_stop') {
      return
    }
  }
  // 服务端没有提供错误内容时保持为空，不推测断流原因。
  throw new ApiError('interrupted', '')
}

type OpenAIStreamPayload = {
  id?: unknown
  model?: unknown
  choices?: Array<{
    delta?: { content?: unknown; reasoning_content?: unknown; reasoning?: unknown }
    finish_reason?: unknown
  }>
  usage?: {
    prompt_tokens?: unknown
    completion_tokens?: unknown
    prompt_tokens_details?: { cached_tokens?: unknown }
  }
  error?: { message?: unknown; code?: unknown; type?: unknown }
}

const asString = (value: unknown): string => (typeof value === 'string' ? value : '')
const asNumber = (value: unknown): number =>
  typeof value === 'number' && Number.isFinite(value) ? value : 0

type OpenAIContentPart =
  | { type: 'text'; text: string }
  | { type: 'image_url'; image_url: { url: string } }

type OpenAIChatMessage = {
  role: 'system' | 'user' | 'assistant'
  content: string | OpenAIContentPart[]
}

/**
 * Anthropic 消息 → OpenAI Chat Completions messages。
 * 图片附件转 image_url（data URL），txt/md 等文本附件拼成文本块；
 * 工具调用块仍不发送（DeepSeek 服务端工具不适用于 OpenAI 协议）。
 */
const toOpenAIChatMessages = (
  body: CreateMessageRequest,
  files?: OpenAIFilePayloadMap
): OpenAIChatMessage[] => {
  const messages: OpenAIChatMessage[] = []
  if (body.system.trim()) {
    messages.push({ role: 'system', content: body.system })
  }
  for (const message of body.messages) {
    if (message.role === 'user') {
      if (typeof message.content === 'string') {
        if (message.content.trim()) {
          messages.push({ role: 'user', content: message.content })
        }
        continue
      }
      const parts: OpenAIContentPart[] = []
      const appendText = (text: string) => {
        if (!text) {
          return
        }
        const last = parts.at(-1)
        if (last?.type === 'text') {
          last.text += text
        } else {
          parts.push({ type: 'text', text })
        }
      }
      for (const block of message.content) {
        if (block.type === 'text') {
          appendText(block.text)
          continue
        }
        const payload = files?.get(block.source.file_id)
        if (!payload) {
          continue
        }
        if (payload.kind === 'image') {
          parts.push({ type: 'image_url', image_url: { url: payload.dataUrl } })
        } else {
          appendText(`\n\n[附件：${payload.name}]\n${payload.text}\n[/附件]\n`)
        }
      }
      if (parts.length === 0) {
        continue
      }
      if (parts.every((part) => part.type === 'text')) {
        const text = parts.map((part) => part.text).join('')
        if (text.trim()) {
          messages.push({ role: 'user', content: text })
        }
      } else {
        messages.push({ role: 'user', content: parts })
      }
      continue
    }
    const text = message.content
      .filter((block) => block.type === 'text')
      .map((block) => block.text)
      .join('')
    if (text.trim()) {
      messages.push({ role: 'assistant', content: text })
    }
  }
  return messages
}

const openAIStopReason = (value: string | null): 'end_turn' | 'max_tokens' | 'refusal' => {
  if (value === 'length') {
    return 'max_tokens'
  }
  if (value === 'content_filter') {
    return 'refusal'
  }
  return 'end_turn'
}

/**
 * OpenAI Chat Completions（stream: true）→ 复用 Anthropic 流式事件结构。
 * 只转换正文与 reasoning_content；tool_calls、附件和 DeepSeek 服务端工具不处理。
 */
async function* streamOpenAIMessage(
  apiKey: string,
  body: CreateMessageRequest,
  signal: AbortSignal,
  provider: Provider,
  files?: OpenAIFilePayloadMap
): AsyncGenerator<MessageStreamEvent> {
  const model = body.model
  const messages = toOpenAIChatMessages(body, files)
  const requestBody: Record<string, unknown> = {
    model,
    messages,
    stream: true,
    stream_options: { include_usage: true },
  }
  // 思考参数按服务商规则/模型名映射；已被判定为不接受思考参数的 base+model 直接跳过
  const appliedReasoning = hasReasoningFallback(provider, 'chat')
    ? []
    : applyReasoningFields(
        requestBody,
        provider,
        body.thinking.type === 'enabled',
        body.output_config?.effort
      )
  applyExtraBody(requestBody, provider.extraBody, {
    model,
    messages,
    stream: true,
  })
  const sendRequest = (payload: Record<string, unknown>) =>
    request(
      messagesUrlFor(provider),
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
          Accept: 'text/event-stream',
        },
        body: JSON.stringify(payload),
        signal,
      },
      true
    )
  let response: Response
  try {
    response = await sendRequest(requestBody)
  } catch (error) {
    if (appliedReasoning.length === 0 || !isUnsupportedReasoningError(error)) {
      throw error
    }
    markReasoningFallback(provider, 'chat')
    const removed = new Set(appliedReasoning)
    const fallback = Object.fromEntries(
      Object.entries(requestBody).filter(([key]) => !removed.has(key))
    )
    response = await sendRequest(fallback)
  }
  const contentType = response.headers.get('Content-Type') ?? ''
  if (!response.body || !contentType.includes('text/event-stream')) {
    throw await readErrorResponse(response, 'protocol', '')
  }

  let started = false
  let thinkingIndex = -1
  let textIndex = -1
  let nextIndex = 0
  let messageId = ''
  let responseModel = model
  let finishReason: string | null = null
  let usage: {
    input_tokens: number
    cache_creation_input_tokens: number
    cache_read_input_tokens: number
    output_tokens: number
  } | null = null

  for await (const { data } of readServerSentEvents(response.body, signal)) {
    if (data.trim() === '[DONE]') {
      break
    }
    let payload: OpenAIStreamPayload
    try {
      payload = JSON.parse(data) as OpenAIStreamPayload
    } catch {
      continue
    }
    if (payload.error) {
      throw new ApiError(
        'stream',
        asString(payload.error.message) || data,
        undefined,
        asString(payload.error.code) || undefined,
        asString(payload.error.type) || undefined,
        data
      )
    }
    messageId ||= asString(payload.id)
    responseModel = asString(payload.model) || responseModel
    if (!started) {
      started = true
      yield {
        type: 'message_start',
        message: { id: messageId || `chatcmpl-${Date.now()}`, model: responseModel },
      }
    }
    const choice = payload.choices?.[0]
    const delta = choice?.delta
    const reasoning = asString(delta?.reasoning_content) || asString(delta?.reasoning)
    if (reasoning) {
      if (thinkingIndex < 0) {
        thinkingIndex = nextIndex++
        yield {
          type: 'content_block_start',
          index: thinkingIndex,
          content_block: { type: 'thinking', thinking: '', signature: '' },
        }
      }
      yield {
        type: 'content_block_delta',
        index: thinkingIndex,
        delta: { type: 'thinking_delta', thinking: reasoning },
      }
    }
    const content = asString(delta?.content)
    if (content) {
      if (thinkingIndex >= 0) {
        yield { type: 'content_block_stop', index: thinkingIndex }
        thinkingIndex = -1
      }
      if (textIndex < 0) {
        textIndex = nextIndex++
        yield {
          type: 'content_block_start',
          index: textIndex,
          content_block: { type: 'text', text: '' },
        }
      }
      yield {
        type: 'content_block_delta',
        index: textIndex,
        delta: { type: 'text_delta', text: content },
      }
    }
    const fr = choice?.finish_reason
    if (typeof fr === 'string') {
      finishReason = fr
    }
    if (payload.usage) {
      const prompt = asNumber(payload.usage.prompt_tokens)
      const cached = asNumber(payload.usage.prompt_tokens_details?.cached_tokens)
      const output = asNumber(payload.usage.completion_tokens)
      usage = {
        input_tokens: prompt,
        cache_creation_input_tokens: 0,
        cache_read_input_tokens: cached,
        output_tokens: output,
      }
    }
  }

  if (!started) {
    yield {
      type: 'message_start',
      message: { id: `chatcmpl-${Date.now()}`, model: responseModel },
    }
  }
  if (thinkingIndex >= 0) {
    yield { type: 'content_block_stop', index: thinkingIndex }
  }
  if (textIndex >= 0) {
    yield { type: 'content_block_stop', index: textIndex }
  }
  yield {
    type: 'message_delta',
    delta: { stop_reason: openAIStopReason(finishReason), stop_sequence: null },
    ...(usage ? { usage } : {}),
  }
  yield { type: 'message_stop' }
}



/**
 * OpenAI 协议入口：先走 Chat Completions；只有请求尚未产出任何事件、
 * 且服务端明确表示不支持 Chat Completions 时，才改用 Responses。
 */
async function* streamOpenAIMessageWithFallback(
  apiKey: string,
  body: CreateMessageRequest,
  signal: AbortSignal,
  provider: Provider,
  files?: OpenAIFilePayloadMap
): AsyncGenerator<MessageStreamEvent> {
  if (
    provider.openaiApi === 'responses' ||
    responsesEndpoints.has(responsesEndpointKey(provider))
  ) {
    yield* streamOpenAIResponsesMessage(apiKey, body, signal, provider, files)
    return
  }
  let emitted = false
  try {
    for await (const event of streamOpenAIMessage(apiKey, body, signal, provider, files)) {
      emitted = true
      yield event
    }
    return
  } catch (error) {
    if (emitted || !isResponsesUnsupportedError(error)) {
      throw error
    }
    let responsesStarted = false
    for await (const event of streamOpenAIResponsesMessage(apiKey, body, signal, provider, files)) {
      if (!responsesStarted) {
        responsesStarted = true
        responsesEndpoints.add(responsesEndpointKey(provider))
      }
      yield event
    }
  }
}

// ---------- OpenAI Responses API（Codex 协议） ----------

type OpenAIResponsesInputPart =
  | { type: 'input_text'; text: string }
  | { type: 'input_image'; image_url: string }

type OpenAIResponsesInputMessage = {
  type: 'message'
  role: 'user' | 'assistant'
  content: string | OpenAIResponsesInputPart[]
}

/**
 * Anthropic 消息 → Responses API 的 input 数组。
 * 文本消息直接传字符串；带图片时用 input_text / input_image 内容块。
 * 文本附件拼进相邻文本块，和 Chat Completions 协议保持一致。
 */
const toOpenAIResponsesInput = (
  body: CreateMessageRequest,
  files?: OpenAIFilePayloadMap
): OpenAIResponsesInputMessage[] => {
  const items: OpenAIResponsesInputMessage[] = []
  for (const message of body.messages) {
    if (message.role === 'user') {
      if (typeof message.content === 'string') {
        if (message.content.trim()) {
          items.push({ type: 'message', role: 'user', content: message.content })
        }
        continue
      }
      const parts: OpenAIResponsesInputPart[] = []
      const appendText = (text: string) => {
        if (!text) {
          return
        }
        const last = parts.at(-1)
        if (last?.type === 'input_text') {
          last.text += text
        } else {
          parts.push({ type: 'input_text', text })
        }
      }
      for (const block of message.content) {
        if (block.type === 'text') {
          appendText(block.text)
          continue
        }
        const payload = files?.get(block.source.file_id)
        if (!payload) {
          continue
        }
        if (payload.kind === 'image') {
          parts.push({ type: 'input_image', image_url: payload.dataUrl })
        } else {
          appendText(`\n\n[附件：${payload.name}]\n${payload.text}\n[/附件]\n`)
        }
      }
      if (parts.length === 0) {
        continue
      }
      if (parts.every((part) => part.type === 'input_text')) {
        const text = parts.map((part) => (part.type === 'input_text' ? part.text : '')).join('')
        if (text.trim()) {
          items.push({ type: 'message', role: 'user', content: text })
        }
      } else {
        items.push({ type: 'message', role: 'user', content: parts })
      }
      continue
    }
    const text = message.content
      .filter((block) => block.type === 'text')
      .map((block) => block.text)
      .join('')
    if (text.trim()) {
      items.push({ type: 'message', role: 'assistant', content: text })
    }
  }
  return items
}

type OpenAIResponsesUsage = {
  input_tokens?: unknown
  output_tokens?: unknown
  prompt_tokens?: unknown
  completion_tokens?: unknown
  input_tokens_details?: { cached_tokens?: unknown }
  prompt_tokens_details?: { cached_tokens?: unknown }
  output_tokens_details?: { reasoning_tokens?: unknown }
}

type OpenAIResponsesResponse = {
  id?: unknown
  model?: unknown
  status?: unknown
  error?: { message?: unknown; code?: unknown; type?: unknown } | null
  incomplete_details?: { reason?: unknown } | null
  usage?: OpenAIResponsesUsage | null
  output?: OpenAIResponsesItem[]
}

type OpenAIResponsesItem = {
  id?: unknown
  type?: unknown
  content?: Array<{ type?: unknown; text?: unknown; refusal?: unknown }>
  summary?: Array<{ type?: unknown; text?: unknown }>
}

type OpenAIResponsesPayload = {
  type?: unknown
  delta?: unknown
  text?: unknown
  item_id?: unknown
  output_index?: unknown
  item?: OpenAIResponsesItem
  part?: { text?: unknown; refusal?: unknown }
  response?: OpenAIResponsesResponse
  error?: { message?: unknown; code?: unknown; type?: unknown } | null
  code?: unknown
  message?: unknown
}

const responsesEffort = (effort: string | undefined): string | undefined => {
  if (!effort) {
    return undefined
  }
  if (effort === 'max' || effort === 'ultra') {
    return 'xhigh'
  }
  if (effort === 'high' || effort === 'medium') {
    return 'high'
  }
  if (effort === 'low' || effort === 'minimal') {
    return 'low'
  }
  return effort
}

const responsesStopReason = (reason?: unknown): StopReason => {
  if (reason === 'max_output_tokens') {
    return 'max_tokens'
  }
  if (reason === 'content_filter') {
    return 'refusal'
  }
  return 'end_turn'
}

const responsesUsage = (raw: OpenAIResponsesUsage | null | undefined): {
  input_tokens: number
  cache_creation_input_tokens: number
  cache_read_input_tokens: number
  output_tokens: number
  total_input_tokens: number
  cached_input_tokens: number
} | null => {
  if (!raw) {
    return null
  }
  const input = asNumber(raw.input_tokens ?? raw.prompt_tokens)
  const output = asNumber(raw.output_tokens ?? raw.completion_tokens)
  const cached = asNumber(
    raw.input_tokens_details?.cached_tokens ?? raw.prompt_tokens_details?.cached_tokens
  )
  if (!input && !output && !cached) {
    return null
  }
  return {
    input_tokens: input,
    cache_creation_input_tokens: 0,
    cache_read_input_tokens: cached,
    output_tokens: output,
    total_input_tokens: input,
    cached_input_tokens: cached,
  }
}

const responsesItemKey = (payload: OpenAIResponsesPayload, fallbackIndex: number): string => {
  const id = asString(payload.item_id)
  if (id) {
    return id
  }
  const index = payload.output_index
  return typeof index === 'number' && Number.isFinite(index)
    ? `index:${index}`
    : `index:${fallbackIndex}`
}

const responsesError = (payload: OpenAIResponsesPayload, data: string): ApiError => {
  const error = payload.response?.error ?? payload.error
  const message =
    asString(error?.message) || asString(payload.message) || data || 'Responses API error'
  const code = asString(error?.code) || asString(payload.code) || undefined
  const type = asString(error?.type) || undefined
  return new ApiError('stream', message, undefined, code, type, data)
}

/**
 * OpenAI Responses API（stream: true，Codex 兼容）→ 复用 Anthropic 流式事件结构。
 *
 * 事件名可能是 `response.created` / `response.in_progress` / `response.output_item.added` /
 * `response.reasoning_summary_text.delta` / `response.output_text.delta` /
 * `response.output_item.done` / `response.completed` / `response.incomplete` /
 * `response.failed` / `error`。不同中转会省略部分事件，这里对 delta 与最终 item 都做兼容，
 * 同一 item 只要收到过 delta 就不再重复发最终文本。
 */
async function* streamOpenAIResponsesMessage(
  apiKey: string,
  body: CreateMessageRequest,
  signal: AbortSignal,
  provider: Provider,
  files?: OpenAIFilePayloadMap
): AsyncGenerator<MessageStreamEvent> {
  const input = toOpenAIResponsesInput(body, files)
  const buildRequestBody = (includeReasoning: boolean): Record<string, unknown> => {
    const requestBody: Record<string, unknown> = {
      model: body.model,
      input,
      stream: true,
      // Codex 中转默认无状态；不要求服务端保存响应。
      store: false,
    }
    if (body.system.trim()) {
      requestBody.instructions = body.system
    }
    if (includeReasoning && body.thinking.type === 'enabled') {
      const effort = responsesEffort(body.output_config?.effort)
      requestBody.reasoning = {
        ...(effort ? { effort } : {}),
        summary: 'auto',
      }
    }
    applyExtraBody(requestBody, provider.extraBody, {
      model: body.model,
      input,
      stream: true,
    })
    return requestBody
  }
  const sendRequest = (payload: Record<string, unknown>) =>
    request(
      responsesUrlFor(provider),
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
          Accept: 'text/event-stream',
        },
        body: JSON.stringify(payload),
        signal,
      },
      true
    )
  const reasoningAllowed =
    body.thinking.type === 'enabled' && !hasReasoningFallback(provider, 'responses')
  const requestBody = buildRequestBody(reasoningAllowed)
  let response: Response
  try {
    response = await sendRequest(requestBody)
  } catch (error) {
    if (!reasoningAllowed || !isUnsupportedReasoningError(error)) {
      throw error
    }
    markReasoningFallback(provider, 'responses')
    const fallback = { ...requestBody }
    delete fallback.reasoning
    response = await sendRequest(fallback)
  }
  const contentType = response.headers.get('Content-Type') ?? ''
  if (!response.body || !contentType.includes('text/event-stream')) {
    throw await readErrorResponse(response, 'protocol', '')
  }

  let started = false
  let thinkingIndex = -1
  let textIndex = -1
  let nextIndex = 0
  let messageId = ''
  let responseModel = body.model
  let stopReason: StopReason = 'end_turn'
  let usage: ReturnType<typeof responsesUsage> = null
  const reasoningItems = new Set<string>()
  const textItems = new Set<string>()

  const startEvent = (): MessageStreamEvent | null => {
    if (started) {
      return null
    }
    started = true
    return {
      type: 'message_start',
      message: { id: messageId || `resp-${Date.now()}`, model: responseModel },
    }
  }

  function* emitThinking(text: string, itemKey: string) {
    if (!text) {
      return
    }
    const start = startEvent()
    if (start) {
      yield start
    }
    reasoningItems.add(itemKey)
    if (thinkingIndex < 0) {
      thinkingIndex = nextIndex++
      yield {
        type: 'content_block_start' as const,
        index: thinkingIndex,
        content_block: { type: 'thinking' as const, thinking: '', signature: '' },
      }
    }
    yield {
      type: 'content_block_delta' as const,
      index: thinkingIndex,
      delta: { type: 'thinking_delta' as const, thinking: text },
    }
  }

  function* emitText(text: string, itemKey: string) {
    if (!text) {
      return
    }
    const start = startEvent()
    if (start) {
      yield start
    }
    textItems.add(itemKey)
    if (thinkingIndex >= 0) {
      yield { type: 'content_block_stop' as const, index: thinkingIndex }
      thinkingIndex = -1
    }
    if (textIndex < 0) {
      textIndex = nextIndex++
      yield {
        type: 'content_block_start' as const,
        index: textIndex,
        content_block: { type: 'text' as const, text: '' },
      }
    }
    yield {
      type: 'content_block_delta' as const,
      index: textIndex,
      delta: { type: 'text_delta' as const, text },
    }
  }

  let eventIndex = 0
  for await (const { event: eventName, data } of readServerSentEvents(response.body, signal)) {
    if (data.trim() === '[DONE]') {
      break
    }
    let payload: OpenAIResponsesPayload
    try {
      payload = JSON.parse(data) as OpenAIResponsesPayload
    } catch {
      continue
    }
    const type = asString(payload.type) || eventName
    if (isErrorBody(payload) || payload.error || type === 'error') {
      throw responsesError(payload, data)
    }
    const result = payload.response
    if (result) {
      messageId ||= asString(result.id)
      responseModel = asString(result.model) || responseModel
      if (result.usage) {
        usage = responsesUsage(result.usage) ?? usage
      }
    }

    if (type === 'response.failed') {
      throw responsesError(payload, data)
    }
    if (type === 'response.created' || type === 'response.in_progress') {
      const start = startEvent()
      if (start) {
        yield start
      }
      continue
    }
    if (type === 'response.completed' || type === 'response.incomplete') {
      if (result?.status === 'failed') {
        throw responsesError(payload, data)
      }
      if (result?.status === 'incomplete' || type === 'response.incomplete') {
        stopReason = responsesStopReason(result?.incomplete_details?.reason)
      }
      // 有些中转不逐字发 delta，只在 response.completed 里带完整 output；补发未输出过的内容。
      if (result?.output) {
        let outputIndex = 0
        for (const item of result.output) {
          const itemType = asString(item.type)
          const key = asString(item.id) || `output:${outputIndex++}`
          if (itemType === 'reasoning') {
            if (!reasoningItems.has(key)) {
              const text =
                (item.summary ?? []).map((part) => asString(part.text)).join('') ||
                (item.content ?? []).map((part) => asString(part.text)).join('')
              yield* emitThinking(text, key)
            }
          } else if (itemType === 'message') {
            if (!textItems.has(key)) {
              const text = (item.content ?? [])
                .map((part) => asString(part.text) || asString(part.refusal))
                .join('')
              yield* emitText(text, key)
            }
          }
        }
      }
      continue
    }

    const itemKey = responsesItemKey(payload, eventIndex++)
    if (
      type === 'response.reasoning_summary_text.delta' ||
      type === 'response.reasoning_text.delta'
    ) {
      yield* emitThinking(asString(payload.delta), itemKey)
      continue
    }
    if (
      type === 'response.reasoning_summary_text.done' ||
      type === 'response.reasoning_text.done'
    ) {
      if (!reasoningItems.has(itemKey)) {
        yield* emitThinking(asString(payload.text), itemKey)
      }
      continue
    }
    if (type === 'response.reasoning_summary_part.done') {
      if (!reasoningItems.has(itemKey)) {
        yield* emitThinking(asString(payload.part?.text), itemKey)
      }
      continue
    }
    if (type === 'response.output_text.delta') {
      yield* emitText(asString(payload.delta), itemKey)
      continue
    }
    if (type === 'response.refusal.delta') {
      stopReason = 'refusal'
      yield* emitText(asString(payload.delta), itemKey)
      continue
    }
    if (
      type === 'response.output_text.done' ||
      type === 'response.refusal.done' ||
      type === 'response.content_part.done'
    ) {
      const text =
        asString(payload.text) || asString(payload.part?.text) || asString(payload.part?.refusal)
      if (type === 'response.refusal.done' || payload.part?.refusal) {
        stopReason = 'refusal'
      }
      if (!textItems.has(itemKey)) {
        yield* emitText(text, itemKey)
      }
      continue
    }
    if (type === 'response.output_item.done' && payload.item) {
      const item = payload.item
      const itemType = asString(item.type)
      const key = asString(item.id) || itemKey
      if (itemType === 'reasoning') {
        if (!reasoningItems.has(key)) {
          const text =
            (item.summary ?? []).map((part) => asString(part.text)).join('') ||
            (item.content ?? []).map((part) => asString(part.text)).join('')
          yield* emitThinking(text, key)
        }
      } else if (itemType === 'message') {
        if (!textItems.has(key)) {
          const text = (item.content ?? [])
            .map((part) => asString(part.text) || asString(part.refusal))
            .join('')
          yield* emitText(text, key)
        }
      }
      continue
    }
  }

  const start = startEvent()
  if (start) {
    yield start
  }
  if (thinkingIndex >= 0) {
    yield { type: 'content_block_stop', index: thinkingIndex }
  }
  if (textIndex >= 0) {
    yield { type: 'content_block_stop', index: textIndex }
  }
  yield {
    type: 'message_delta',
    delta: { stop_reason: stopReason, stop_sequence: null },
    ...(usage ? { usage } : {}),
  }
  yield { type: 'message_stop' }
}
