/**
 * 把 Electron nativeImage 不支持的格式（webp 等）解码成 PNG：
 * 在隐藏窗口里用 <img src="data:..."> + canvas 解码，导出 PNG。
 * 用法：npx electron webp-to-png.js <源图> <输出.png>
 */
const { app, BrowserWindow } = require('electron')
const fs = require('node:fs')
const path = require('node:path')

app.whenReady().then(async () => {
  const [sourceArg, outputArg] = process.argv.slice(2)
  if (!sourceArg || !outputArg) {
    console.error('usage: npx electron webp-to-png.js <source-image> <output.png>')
    app.exit(1)
    return
  }
  const win = new BrowserWindow({ show: false })
  try {
    await win.loadURL('about:blank')
    const base64 = fs.readFileSync(sourceArg).toString('base64')
    const mime = path.extname(sourceArg).toLowerCase() === '.webp' ? 'image/webp' : 'image/png'
    const dataUrl = await win.webContents.executeJavaScript(
      `new Promise((resolve) => {
        const img = new Image()
        img.onload = () => {
          const canvas = document.createElement('canvas')
          canvas.width = img.naturalWidth
          canvas.height = img.naturalHeight
          canvas.getContext('2d').drawImage(img, 0, 0)
          try {
            resolve(canvas.toDataURL('image/png'))
          } catch (error) {
            resolve('')
          }
        }
        img.onerror = () => resolve('')
        img.src = 'data:${mime};base64,${base64}'
      })`
    )
    if (!dataUrl || !dataUrl.startsWith('data:image/png')) {
      console.error('decode failed: ' + sourceArg)
      app.exit(2)
      return
    }
    fs.mkdirSync(path.dirname(outputArg), { recursive: true })
    fs.writeFileSync(outputArg, Buffer.from(dataUrl.split(',')[1], 'base64'))
    console.log('[webp-to-png] wrote ' + outputArg)
    app.quit()
  } catch (error) {
    console.error(String(error))
    app.exit(1)
  }
})
