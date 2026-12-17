import { formatDate } from '../../utils/format.js'
import * as db from './db.js'
import type { ImportProgressCallback } from './history/importArchive.js'
import { appendHistory, replaceHistory, useChatStore } from './store.js'
import type { Session } from './types.js'

export { BackupError } from './history/errors.js'

// 导入、导出与全部删除串行处理，避免读取归档时数据被清空或两个替换事务交错。
let backupQueue: Promise<unknown> = Promise.resolve()

const enqueueBackup = <T>(run: () => Promise<T>): Promise<T> => {
  const task = backupQueue.then(run)
  backupQueue = task.catch(() => {})
  return task
}

const backupFileName = (date: Date) => `deepseek_data-${formatDate(date)}.zip`

/** 标题里去掉文件名非法字符，并限制长度。 */
const titlePart = (title: string) => {
  const value = title
    .replace(/[\\/:*?"<>|]/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 50)
  return value || 'untitled'
}

const sessionFileName = (date: Date, title: string) =>
  `deepseek_data-${formatDate(date)}-${titlePart(title)}.zip`

/**
 * 导出为历史会话导出格式的 ZIP，可再次导入。
 * 传入 sessionId 时只导出该会话，但仍写完整的 manifest 与会话索引，可单独导入。
 */
export const exportHistory = (sessionId?: string): Promise<{ name: string; blob: Blob }> =>
  enqueueBackup(async () => {
    // 列表和已加载内容保留导出开始时的快照；未打开的会话逐条读取，不填满详情缓存。
    const { sessions, sessionCache } = useChatStore.getState()
    const targets = sessionId ? sessions.filter((summary) => summary.id === sessionId) : sessions
    if (sessionId && targets.length === 0) {
      throw new Error(`History session not found: ${sessionId}`)
    }
    async function* readSessions(): AsyncGenerator<Session> {
      for (const summary of targets) {
        const session = Object.hasOwn(sessionCache, summary.id)
          ? sessionCache[summary.id]
          : await db.loadSession(summary.id)
        if (!session) {
          throw new Error(`History session disappeared during export: ${summary.id}`)
        }
        // 详情读取期间可能重命名，归档标题与开始时的列表保持一致。
        yield { ...session, ...summary }
      }
    }
    const { exportArchive } = await import('./history/exportArchive.js')
    const now = new Date()
    const blob = await exportArchive(readSessions())
    return {
      name: sessionId && targets[0] ? sessionFileName(now, targets[0].title) : backupFileName(now),
      blob,
    }
  })

/**
 * 确认导入后调用：先检查 ZIP 格式与版本；通过后从 ZIP 流式写入暂存，
 * 成功才把归档会话追加到现有会话与图片原件中（已有会话不变）。返回本次新增的会话数。
 */
export const importHistory = (file: File, onProgress?: ImportProgressCallback): Promise<number> =>
  enqueueBackup(async () => {
    const { checkArchiveFormat, importArchive } = await import('./history/importArchive.js')
    await checkArchiveFormat(file)
    return appendHistory(() => importArchive(file, onProgress))
  })

/** 确认删除后调用：以空历史原子替换全部本地会话与附件，保留 API Key 和其他设置。 */
export const clearHistory = (): Promise<void> =>
  enqueueBackup(async () => {
    await replaceHistory(async () => {})
  })
