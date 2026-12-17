/**
 * Android 原生 HTTP 桥。
 *
 * WebView 里的 fetch 会做 CORS 预检：火山方舟等兼容服务商的
 * Access-Control-Allow-Headers 不包含 Authorization，带 Key 的请求会在浏览器层
 * 直接 Failed to fetch，根本到不了服务端。OpenAI 协议改为走原生 HttpURLConnection，
 * 原生请求没有 CORS 限制；返回的分片在这里重新组装成标准 Response，
 * 流式解析仍沿用原来的 SSE 解析器。
 *
 * 桌面浏览器没有 DSChatHttp，nativeFetch 自动退回 fetch。
 */

type NativeBridge = {
  start: (id: string, url: string, method: string, headersJson: string, body: string) => void
  abort: (id: string) => void
}

type NativeEvent = {
  id: string
  type: 'headers' | 'chunk' | 'end' | 'error'
  status?: number
  statusText?: string
  headers?: Record<string, string>
  data?: string
  message?: string
}

type PendingRequest = {
  id: string
  bridge: NativeBridge
  resolve: (response: Response) => void
  reject: (error: unknown) => void
  controller: ReadableStreamDefaultController<Uint8Array> | null
  done: boolean
  signal?: AbortSignal
  onAbort?: () => void
}

type NativeWindow = Window & {
  DSChatHttp?: NativeBridge
  __dscHttpEvent?: (raw: string) => void
}

const nativeWindow = window as NativeWindow
const pending = new Map<string, PendingRequest>()
let nextId = 0

const getBridge = (): NativeBridge | null => {
  const bridge = nativeWindow.DSChatHttp
  return bridge && typeof bridge.start === 'function' ? bridge : null
}

const cleanup = (entry: PendingRequest) => {
  entry.done = true
  pending.delete(entry.id)
  if (entry.signal && entry.onAbort) {
    entry.signal.removeEventListener('abort', entry.onAbort)
  }
}

const fail = (entry: PendingRequest, error: unknown) => {
  if (entry.done) {
    return
  }
  if (entry.controller) {
    try {
      entry.controller.error(error)
    } catch {
      // 流已经被取消或关闭
    }
  } else {
    entry.reject(error)
  }
  cleanup(entry)
}

const decodeBase64 = (value: string): Uint8Array => {
  const binary = atob(value)
  const bytes = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index)
  }
  return bytes
}

/** 原生侧每条事件都是一段 JSON 字符串，按 id 分发到对应的流。 */
nativeWindow.__dscHttpEvent = (raw: string) => {
  let event: NativeEvent
  try {
    event = JSON.parse(raw) as NativeEvent
  } catch {
    return
  }
  const entry = pending.get(event.id)
  if (!entry) {
    return
  }
  if (event.type === 'headers') {
    if (entry.controller || entry.done) {
      return
    }
    const headers = new Headers(event.headers ?? {})
    const status =
      typeof event.status === 'number' && event.status >= 200 && event.status <= 599
        ? event.status
        : 502
    const statusText = event.statusText ?? ''
    // 204/205/304 按规范不能有响应体，直接结束。
    if (status === 204 || status === 205 || status === 304) {
      entry.resolve(new Response(null, { status, statusText, headers }))
      cleanup(entry)
      return
    }
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        entry.controller = controller
      },
      cancel() {
        if (entry.done) {
          return
        }
        try {
          entry.bridge.abort(entry.id)
        } catch {
          // 原生请求可能已经结束
        }
        cleanup(entry)
      },
    })
    entry.resolve(new Response(stream, { status, statusText, headers }))
    return
  }
  if (event.type === 'chunk') {
    if (!entry.controller || entry.done) {
      return
    }
    try {
      const bytes = decodeBase64(event.data ?? '')
      if (bytes.byteLength) {
        entry.controller.enqueue(bytes)
      }
    } catch (error) {
      fail(entry, error)
    }
    return
  }
  if (event.type === 'end') {
    if (entry.controller && !entry.done) {
      try {
        entry.controller.close()
      } catch {
        // 已取消
      }
    }
    cleanup(entry)
    return
  }
  if (event.type === 'error') {
    fail(entry, new Error(event.message || 'Native HTTP request failed'))
  }
}

export const nativeFetch = (url: string, init: RequestInit): Promise<Response> => {
  const bridge = getBridge()
  // 桌面浏览器或桥不可用时保持标准 fetch 行为。
  if (!bridge) {
    return fetch(url, init)
  }
  // 目前原生桥只传文本请求体；FormData 等仍回退到 fetch。
  if (init.body != null && typeof init.body !== 'string') {
    return fetch(url, init)
  }
  if (init.signal?.aborted) {
    return Promise.reject(init.signal.reason ?? new DOMException('Aborted', 'AbortError'))
  }

  const id = `dsc-http-${Date.now().toString(36)}-${(nextId += 1)}`
  const headers = Object.fromEntries(new Headers(init.headers).entries())
  return new Promise<Response>((resolve, reject) => {
    const entry: PendingRequest = {
      id,
      bridge,
      resolve,
      reject,
      controller: null,
      done: false,
      signal: init.signal ?? undefined,
    }
    pending.set(id, entry)

    if (init.signal) {
      entry.onAbort = () => {
        try {
          bridge.abort(id)
        } catch {
          // 原生请求可能已经结束
        }
        fail(
          entry,
          init.signal?.reason ?? new DOMException('The request was aborted.', 'AbortError')
        )
      }
      init.signal.addEventListener('abort', entry.onAbort, { once: true })
    }

    try {
      bridge.start(
        id,
        url,
        (init.method ?? 'GET').toUpperCase(),
        JSON.stringify(headers),
        typeof init.body === 'string' ? init.body : ''
      )
    } catch (error) {
      fail(entry, error)
    }
  })
}
