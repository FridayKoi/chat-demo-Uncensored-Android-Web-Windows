import { createRoot } from 'react-dom/client'
import { App } from './app/App.js'
import { setupTheme } from './app/theme.js'
import { FONT_SCALE_FACTOR, useSettings } from './services/settings.js'
import { ensureKatex } from './services/markdown/katex.js'
import './app/theme.css'
import './app/global.css'

ensureKatex()
setupTheme()

/*
 * 首帧之前就写入用户字体档位。放到 App 的 effect 里做，第一帧会先按默认字号排版，
 * 下一帧再缩放，欢迎页输入框会明显跳一下。
 */
const initialFontFactor = FONT_SCALE_FACTOR[useSettings.getState().fontScale]
document.documentElement.style.setProperty('--ui-zoom', String(initialFontFactor))
if (initialFontFactor === 1) {
  document.documentElement.style.removeProperty('zoom')
} else {
  document.documentElement.style.setProperty('zoom', String(initialFontFactor))
}

createRoot(document.getElementById('root') as HTMLElement).render(<App />)
