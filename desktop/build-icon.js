/**
 * 用 Electron 的 nativeImage 把源图（webp/png）转成多尺寸 Windows .ico。
 * 用法：npx electron build-icon.js <源图路径> <输出 ico 路径>
 * 图标源文件为 desktop/build/icon-src.png（由项目鲸鱼线稿 logo 合成），与手机端保持一致。
 */
const { app, nativeImage } = require('electron')
const fs = require('node:fs')
const path = require('node:path')

const [, , sourceArg, outputArg] = process.argv
if (!sourceArg || !outputArg) {
  console.error('usage: npx electron build-icon.js <source-image> <output.ico>')
  process.exit(1)
}

const source = nativeImage.createFromPath(sourceArg)
if (source.isEmpty()) {
  console.error('cannot load image: ' + sourceArg)
  process.exit(1)
}

const sizes = [16, 24, 32, 48, 64, 128, 256]
const entries = []
for (const size of sizes) {
  const resized = source.resize({ width: size, height: size, quality: 'best' })
  const png = resized.toPNG()
  entries.push({ size, png })
  console.log(`[build-icon] ${size}x${size} -> ${png.length} bytes`)
}

// ICO 容器：ICONDIR + N 个 ICONDIRENTRY + N 段 PNG（Vista+ 支持 PNG 载荷）
const header = Buffer.alloc(6)
header.writeUInt16LE(0, 0) // reserved
header.writeUInt16LE(1, 2) // type: icon
header.writeUInt16LE(entries.length, 4)

const directory = Buffer.alloc(16 * entries.length)
let offset = 6 + directory.length
entries.forEach((entry, index) => {
  const base = index * 16
  directory.writeUInt8(entry.size === 256 ? 0 : entry.size, base + 0)
  directory.writeUInt8(entry.size === 256 ? 0 : entry.size, base + 1)
  directory.writeUInt8(0, base + 2) // palette
  directory.writeUInt8(0, base + 3) // reserved
  directory.writeUInt16LE(1, base + 4) // planes
  directory.writeUInt16LE(32, base + 6) // bpp
  directory.writeUInt32LE(entry.png.length, base + 8)
  directory.writeUInt32LE(offset, base + 12)
  offset += entry.png.length
})

fs.mkdirSync(path.dirname(outputArg), { recursive: true })
fs.writeFileSync(outputArg, Buffer.concat([header, directory, ...entries.map((e) => e.png)]))
console.log('[build-icon] wrote ' + outputArg)
app.exit(0)
