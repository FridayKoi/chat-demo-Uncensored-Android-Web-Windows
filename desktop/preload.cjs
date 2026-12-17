/**
 * DS Chat 桌面壳 preload。
 *
 * 与 Android 壳相同的桥契约：
 * - 页面调用 window.DSChatHttp.start(id, url, method, headersJson, body) / abort(id)
 * - 主进程通过 `dsc:http:event` 回传 JSON 事件（headers / chunk(base64) / end / error），
 *   这里转发给页面注册的 window.__dscHttpEvent
 * - DSCHAT_DESKTOP 标记让 Web 代码把所有 API 请求都走主进程桥，彻底绕开 CORS
 *
 * 说明：壳只加载本地打包产物（dschat://app），preload 与页面共享 window，
 * 因此这里的 window 即页面可见的全局对象（与 Android evaluateJavascript 注入同一模型）。
 */
const { ipcRenderer } = require('electron')

window.DSChatHttp = {
  start: (id, url, method, headersJson, body) => {
    ipcRenderer.send('dsc:http:start', { id, url, method, headersJson, body })
  },
  abort: (id) => {
    ipcRenderer.send('dsc:http:abort', id)
  },
}

window.DSCHAT_DESKTOP = true

ipcRenderer.on('dsc:http:event', (_event, json) => {
  try {
    if (typeof window.__dscHttpEvent === 'function') {
      // Android 壳传入 JSON 字符串，页面里会 JSON.parse；这里保持同一契约。
      window.__dscHttpEvent(typeof json === 'string' ? json : JSON.stringify(json))
    }
  } catch {
    // 页面尚未准备好或已卸载，丢弃该事件
  }
})
