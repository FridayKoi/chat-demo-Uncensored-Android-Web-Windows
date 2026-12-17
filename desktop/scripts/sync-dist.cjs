/** 把仓库根目录 dist 同步到本目录，供 electron-builder 打进安装包。（CommonJS：避免 ESM 加载差异） */
const { cpSync, existsSync, rmSync } = require('node:fs')
const path = require('node:path')

const source = path.resolve(__dirname, '..', '..', 'dist')
const dest = path.resolve(__dirname, '..', 'dist')

if (!existsSync(path.join(source, 'index.html'))) {
  console.error(`找不到 ${source}，请先在仓库根目录构建网页产物`)
  process.exit(1)
}
rmSync(dest, { recursive: true, force: true })
cpSync(source, dest, { recursive: true })
console.log(`[sync-dist] ${source} -> ${dest}`)
