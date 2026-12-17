/**
 * DS Chat 桌面壳（Electron）。
 *
 * 与 Android 壳同构：
 * - WebViewAssetLoader  → dschat://app 自定义协议，直接映射仓库根目录 dist，不需要 localhost
 * - DSChatHttp 桥       → 渲染进程把请求交给主进程（Node fetch），绕开浏览器 CORS；
 *                          事件仍按 `window.__dscHttpEvent(json)` 契约回传（headers / chunk(base64) / end / error）
 * - DSChatNative        → 桌面不需要：震动等能力页面会自动回退；导出 ZIP 走 Chromium 下载（弹系统保存对话框）
 */
const { app, BrowserWindow, Menu, protocol, session, ipcMain, shell, dialog } = require('electron')
const http = require('node:http')
const path = require('node:path')
const fs = require('node:fs')
const os = require('node:os')

const SCHEME = 'dschat'
const SELFTEST = process.env.DSCHAT_SELFTEST === '1'
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

function resolveDist() {
  const candidates = [
    path.join(__dirname, 'dist'),
    path.join(__dirname, '..', 'dist'),
  ]
  for (const dir of candidates) {
    if (fs.existsSync(path.join(dir, 'index.html'))) {
      return dir
    }
  }
  return null
}

const DIST = resolveDist()

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.txt': 'text/plain; charset=utf-8',
  '.wasm': 'application/wasm',
}

// 标准协议才能用相对路径、localStorage、IndexedDB 等能力；必须在 app ready 之前注册
protocol.registerSchemesAsPrivileged([
  { scheme: SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true } },
])

// ---------- DSChatHttp 桥 ----------

const httpRequests = new Map()

ipcMain.on('dsc:http:start', (event, payload) => {
  const { id, url, method, headersJson, body } = payload ?? {}
  if (typeof id !== 'string' || typeof url !== 'string') {
    return
  }
  const previous = httpRequests.get(id)
  if (previous) {
    previous.aborted = true
    try {
      previous.controller.abort()
    } catch {}
    httpRequests.delete(id)
  }
  const controller = new AbortController()
  const entry = { controller, aborted: false }
  httpRequests.set(id, entry)

  let headers = {}
  try {
    headers = JSON.parse(headersJson || '{}')
  } catch {}
  const upper = String(method || 'GET').toUpperCase()
  const init = { method: upper, headers, signal: controller.signal }
  if (body && upper !== 'GET' && upper !== 'HEAD') {
    init.body = body
  }

  const sender = event.sender
  const send = (json) => {
    if (!sender.isDestroyed()) {
      sender.send('dsc:http:event', json)
    }
  }
  const finish = () => {
    httpRequests.delete(id)
  }

  void (async () => {
    let response
    try {
      response = await fetch(url, init)
    } catch (error) {
      if (!entry.aborted) {
        send({
          id,
          type: 'error',
          message: error instanceof Error ? error.message : String(error),
        })
      }
      finish()
      return
    }
    const responseHeaders = {}
    response.headers.forEach((value, key) => {
      responseHeaders[key] = value
    })
    send({
      id,
      type: 'headers',
      status: response.status,
      statusText: response.statusText,
      headers: responseHeaders,
    })
    try {
      if (response.body) {
        for await (const chunk of response.body) {
          if (entry.aborted) {
            break
          }
          const buffer = Buffer.from(chunk)
          if (buffer.length > 0) {
            send({ id, type: 'chunk', data: buffer.toString('base64') })
          }
        }
      }
      if (!entry.aborted) {
        send({ id, type: 'end' })
      }
    } catch (error) {
      if (!entry.aborted) {
        send({
          id,
          type: 'error',
          message: error instanceof Error ? error.message : String(error),
        })
      }
    }
    finish()
  })()
})

ipcMain.on('dsc:http:abort', (_event, id) => {
  const entry = httpRequests.get(id)
  if (!entry) {
    return
  }
  entry.aborted = true
  try {
    entry.controller.abort()
  } catch {}
  httpRequests.delete(id)
})

// ---------- 静态资源 ----------

function serveFromDist(request) {
  const url = new URL(request.url)
  let pathname = decodeURIComponent(url.pathname)
  if (pathname.endsWith('/')) {
    pathname += 'index.html'
  }
  const root = path.normalize(DIST + path.sep)
  const filePath = path.normalize(path.join(DIST, pathname))
  if (
    !filePath.startsWith(root) ||
    !fs.existsSync(filePath) ||
    !fs.statSync(filePath).isFile()
  ) {
    return new Response('Not Found', { status: 404 })
  }
  const type = MIME[path.extname(filePath).toLowerCase()] ?? 'application/octet-stream'
  return new Response(fs.readFileSync(filePath), {
    headers: { 'Content-Type': type, 'Cache-Control': 'no-cache' },
  })
}

// ---------- 窗口 ----------

function createWindow() {
  Menu.setApplicationMenu(null)
  const win = new BrowserWindow({
    width: 1200,
    height: 820,
    minWidth: 420,
    minHeight: 320,
    show: false,
    backgroundColor: '#101012',
    autoHideMenuBar: true,
    title: 'DS Chat',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      // 页面只加载本地打包产物，与 Android WebView 同一信任模型：
      // preload 与页面同域共享 window，桥函数直接挂到 window 上。
      contextIsolation: false,
      sandbox: false,
      nodeIntegration: false,
      spellcheck: false,
    },
  })
  win.once('ready-to-show', () => win.show())
  // Markdown 里的外链交给系统浏览器打开
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) {
      void shell.openExternal(url)
    }
    return { action: 'deny' }
  })
  win.webContents.on('before-input-event', (_event, input) => {
    const isF12 = input.type === 'keyDown' && input.key === 'F12'
    const isCtrlShiftI =
      input.type === 'keyDown' &&
      input.control &&
      input.shift &&
      String(input.key).toLowerCase() === 'i'
    if (isF12 || isCtrlShiftI) {
      win.webContents.toggleDevTools()
    }
  })
  void win.loadURL(`${SCHEME}://app/index.html`)
  return win
}

// ---------- 自测（DSCHAT_SELFTEST=1 时启用） ----------
// 内置一个临时 mock 服务端，自动注入测试服务商并发送消息，
// 验证 dschat 协议加载、DSChatHttp 桥流式回传，以及 OpenAI Chat / Responses / Anthropic 三条链路，
// 结束后清理测试数据、截图、退出进程。

function startSelftestMock() {
  const hits = []
  const cors = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'POST, GET, OPTIONS',
    'Access-Control-Allow-Headers':
      'authorization, content-type, accept, x-api-key, anthropic-version, anthropic-beta',
  }
  const server = http.createServer((req, res) => {
    if (req.method === 'OPTIONS') {
      res.writeHead(204, cors)
      res.end()
      return
    }
    if (req.method === 'GET' && req.url === '/stats') {
      res.writeHead(200, { ...cors, 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ hits }))
      return
    }
    const chunks = []
    req.on('data', (chunk) => chunks.push(chunk))
    req.on('end', () => {
      let body = {}
      try {
        body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')
      } catch {}
      const model = String(body.model ?? '')
      const sse = (events) => {
        res.writeHead(200, {
          ...cors,
          'Content-Type': 'text/event-stream',
          'Cache-Control': 'no-cache',
        })
        for (const event of events) {
          res.write(`event: ${event.type ?? 'message'}\ndata: ${JSON.stringify(event)}\n\n`)
        }
        res.end()
      }
      if (req.url.endsWith('/chat/completions')) {
        hits.push({ path: 'chat/completions', model })
        if (!body.stream) {
          res.writeHead(200, { ...cors, 'Content-Type': 'application/json' })
          res.end(
            JSON.stringify({
              id: 'chatcmpl-mock',
              model,
              choices: [{ message: { role: 'assistant', content: 'hi' }, finish_reason: 'stop' }],
            })
          )
          return
        }
        sse([
          { id: 'chatcmpl-mock', model, choices: [{ delta: { content: 'Chat 接口回复。' } }] },
          {
            id: 'chatcmpl-mock',
            model,
            choices: [{ delta: {}, finish_reason: 'stop' }],
            usage: { prompt_tokens: 10, completion_tokens: 6 },
          },
        ])
        return
      }
      if (req.url.endsWith('/responses')) {
        hits.push({ path: 'responses', model })
        sse([
          {
            type: 'response.created',
            response: { id: 'resp-mock', model, status: 'in_progress' },
          },
          {
            type: 'response.output_text.delta',
            item_id: 'msg_1',
            output_index: 0,
            delta: 'Responses 接口回复。',
          },
          {
            type: 'response.completed',
            response: {
              id: 'resp-mock',
              model,
              status: 'completed',
              usage: { input_tokens: 12, output_tokens: 8, input_tokens_details: { cached_tokens: 2 } },
            },
          },
        ])
        return
      }
      if (req.url.endsWith('/messages')) {
        hits.push({ path: 'messages', model, stream: body.stream === true })
        if (!body.stream) {
          res.writeHead(200, { ...cors, 'Content-Type': 'application/json' })
          res.end(
            JSON.stringify({
              id: 'msg-mock',
              role: 'assistant',
              content: [{ type: 'text', text: 'hi' }],
              stop_reason: 'end_turn',
            })
          )
          return
        }
        sse([
          { type: 'message_start', message: { id: 'msg-mock', model } },
          { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
          {
            type: 'content_block_delta',
            index: 0,
            delta: { type: 'text_delta', text: 'Anthropic 接口回复。' },
          },
          { type: 'content_block_stop', index: 0 },
          {
            type: 'message_delta',
            delta: { stop_reason: 'end_turn', stop_sequence: null },
            usage: { input_tokens: 9, output_tokens: 7 },
          },
          { type: 'message_stop' },
        ])
        return
      }
      res.writeHead(404, { ...cors, 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ error: { message: `not found: ${req.url}` } }))
    })
  })
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () =>
      resolve({ server, port: server.address().port, hits })
    )
  })
}

async function runSelftest(win, mock) {
  const results = { phases: {}, console: [] }
  win.webContents.on('console-message', (_event, _level, message) => {
    if (results.console.length < 60) {
      results.console.push(String(message).slice(0, 220))
    }
  })
  const evaluate = async (code) => {
    try {
      return await win.webContents.executeJavaScript(code, true)
    } catch (error) {
      return { ok: false, reason: String(error?.message ?? error) }
    }
  }
  const waitFor = async (code, timeoutMs = 20000) => {
    const startedAt = Date.now()
    for (;;) {
      const value = await evaluate(code)
      if (value === true) {
        return true
      }
      if (Date.now() - startedAt > timeoutMs) {
        return false
      }
      await delay(200)
    }
  }
  const configure = (openaiApi, protocol, model) => `
    localStorage.setItem('chat-demo:providers', JSON.stringify([{
      id: 'p-shell',
      name: 'MockShell',
      protocol: ${JSON.stringify(protocol)},
      openaiApi: ${JSON.stringify(openaiApi)},
      apiBase: 'http://127.0.0.1:${mock.port}/v1',
      apiKey: 'test-key',
      model: ${JSON.stringify(model)},
      contextWindow: 8000
    }]));
    localStorage.setItem('chat-demo:active-provider', 'p-shell');
    'ok'
  `
  const sendMessageScript = (message, reply) => ` (async () => {
    const findSend = () =>
      [...document.querySelectorAll('button')].find(
        (b) => b.getAttribute('aria-label') === '发送' || (b.textContent || '').trim() === '发送'
      )
    for (let i = 0; i < 40; i++) {
      const ta = document.querySelector('textarea')
      if (ta && findSend()) break
      await new Promise((r) => setTimeout(r, 100))
    }
    const ta = document.querySelector('textarea')
    const btn = findSend()
    if (!ta || !btn) return { ok: false, reason: 'textarea/send button not ready' }
    const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set
    set.call(ta, ${JSON.stringify(message)})
    ta.dispatchEvent(new Event('input', { bubbles: true }))
    await new Promise((r) => setTimeout(r, 150))
    btn.click()
    for (let i = 0; i < 80; i++) {
      await new Promise((r) => setTimeout(r, 200))
      if ((document.body.innerText || '').includes(${JSON.stringify(reply)})) return { ok: true }
    }
    return {
      ok: false,
      reason: 'reply not shown',
      text: (document.body.innerText || '').slice(0, 400),
    }
  })() `
  const reloadAndSettle = async () => {
    win.webContents.reload()
    await waitFor(`!!document.querySelector('textarea')`)
    await delay(600)
  }
  const phase = async (name, { openaiApi, protocol, model, message, reply, screenshot }) => {
    await evaluate(configure(openaiApi, protocol, model))
    await reloadAndSettle()
    results.phases[`${name}-diag`] = await evaluate(
      `JSON.stringify({
        origin: location.origin,
        bridge: typeof window.DSChatHttp,
        handler: typeof window.__dscHttpEvent,
        desktop: window.DSCHAT_DESKTOP === true,
      })`
    )
    const result = await evaluate(sendMessageScript(message, reply))
    results.phases[name] = result
    if (result && result.ok && screenshot) {
      const image = await win.webContents.capturePage().catch(() => null)
      if (image) {
        const file = path.join(os.tmpdir(), 'dschat-desktop-selftest.png')
        fs.writeFileSync(file, image.toPNG())
        results.screenshot = file
      }
    }
    return result
  }

  await waitFor(`!!document.querySelector('textarea')`)
  await delay(500)
  await phase('openaiChat', {
    openaiApi: 'chat',
    protocol: 'openai',
    model: 'gpt-6.1-sol',
    message: '桌面壳测试 Chat 接口。',
    reply: 'Chat 接口回复。',
    screenshot: true,
  })
  await phase('openaiResponses', {
    openaiApi: 'responses',
    protocol: 'openai',
    model: 'gpt-6.1-sol',
    message: '桌面壳测试 Responses 接口。',
    reply: 'Responses 接口回复。',
  })
  await phase('anthropic', {
    openaiApi: undefined,
    protocol: 'anthropic',
    model: 'deepseek-flash',
    message: '桌面壳测试 Anthropic 接口。',
    reply: 'Anthropic 接口回复。',
  })

  // 清理自测写入的数据，不留 MockShell 会话/服务商
  await evaluate(`(async () => {
    localStorage.clear()
    await new Promise((resolve) => {
      const req = indexedDB.open('chat-demo')
      req.onerror = () => resolve()
      req.onblocked = () => resolve()
      req.onsuccess = () => {
        const db = req.result
        const stores = ['sessions', 'sessionSummaries', 'files', 'sessionsStaging', 'filesStaging']
        try {
          const tx = db.transaction(stores, 'readwrite')
          for (const name of stores) tx.objectStore(name).clear()
          tx.oncomplete = () => { db.close(); resolve() }
          tx.onerror = () => { db.close(); resolve() }
        } catch {
          db.close(); resolve()
        }
      }
    })
    return 'cleaned'
  })()`)
  results.mockHits = mock.hits
  // 打包版（GUI 子系统）stdout 不可见时，把结果落到临时文件，便于自动化验证
  const resultFile = path.join(os.tmpdir(), 'dschat-desktop-selftest.json')
  fs.writeFileSync(resultFile, JSON.stringify(results))
  console.log('[dschat-selftest-file] ' + resultFile)
  console.log('[dschat-selftest] ' + JSON.stringify(results))
  app.quit()
}

// ---------- 启动 ----------

// 自测使用独立的临时用户目录，避免清空用户正式数据（%APPDATA%/DS Chat）或被单实例锁拦截
if (SELFTEST) {
  const selftestProfile = path.join(os.tmpdir(), 'dschat-selftest-profile')
  try {
    fs.rmSync(selftestProfile, { recursive: true, force: true })
  } catch {}
  app.setPath('userData', selftestProfile)
  app.setPath('sessionData', selftestProfile)
}

const gotLock = app.requestSingleInstanceLock()
console.log(`[dschat] starting (selftest=${SELFTEST}, lock=${gotLock}, dist=${DIST ?? 'missing'})`)
if (!gotLock) {
  app.quit()
} else {
  app.on('second-instance', () => {
    const [existing] = BrowserWindow.getAllWindows()
    if (existing) {
      if (existing.isMinimized()) {
        existing.restore()
      }
      existing.focus()
    }
  })
  app.on('window-all-closed', () => app.quit())

  void app.whenReady().then(() => {
    if (!DIST) {
      dialog.showErrorBox(
        'DS Chat 桌面壳',
        `找不到网页构建产物 dist。
请先在仓库根目录执行构建：
pnpm build
（或在 desktop 目录执行 npm run sync 把根目录 dist 复制到本目录下。）`
      )
      app.quit()
      return
    }
    protocol.handle(SCHEME, serveFromDist)
    // 本地可信内容：授予剪贴板、麦克风等权限（语音输入/朗读/复制）
    session.defaultSession.setPermissionRequestHandler((_wc, _permission, callback) => callback(true))
    const win = createWindow()
    if (SELFTEST) {
      void startSelftestMock().then((mock) => runSelftest(win, mock))
    }
  })
}
