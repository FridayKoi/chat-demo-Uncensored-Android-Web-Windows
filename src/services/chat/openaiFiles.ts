import { throwIfAborted } from '../../utils/abort.js'
import type {
  MessageParam,
  OpenAIFilePayload,
  OpenAIFilePayloadMap,
} from '../api/types.js'
import {
  isOpenAIImageName,
  isOpenAITextName,
} from '../attachments.js'
import { loadFile } from './db.js'
import type { FileAttachment } from './types.js'

/** 单张图片长边上限；base64 会显著增大体积，2048 足够常规识别 */
const MAX_IMAGE_EDGE = 2048
/** 单个文本附件最多带入的字符数 */
const MAX_TEXT_CHARS = 200_000
/** 所有文本附件合计上限，避免挤占上下文 */
const MAX_TOTAL_TEXT_CHARS = 400_000

const blobToDataUrl = (blob: Blob): Promise<string> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = () => reject(reader.error ?? new Error('Cannot read file'))
    reader.readAsDataURL(blob)
  })

const imageToDataUrl = async (blob: Blob, signal: AbortSignal): Promise<string | null> => {
  throwIfAborted(signal)
  const bitmap = await createImageBitmap(blob)
  try {
    const scale = Math.min(1, MAX_IMAGE_EDGE / Math.max(bitmap.width, bitmap.height))
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(bitmap.width * scale))
    canvas.height = Math.max(1, Math.round(bitmap.height * scale))
    const context = canvas.getContext('2d')
    if (!context) {
      return null
    }
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
    const type = blob.type === 'image/png' ? 'image/png' : 'image/jpeg'
    const resized = await new Promise<Blob | null>((resolve) => {
      canvas.toBlob(resolve, type, type === 'image/jpeg' ? 0.85 : undefined)
    })
    canvas.width = canvas.height = 0
    throwIfAborted(signal)
    return resized ? await blobToDataUrl(resized) : null
  } finally {
    bitmap.close()
  }
}

/**
 * 收集本次 OpenAI 请求真正引用的本地附件，并转换成可直接放进
 * Chat Completions content 数组的 loader：
 * - 图片 → data URL（长边缩到 2048，JPEG/PNG）
 * - txt/md/代码等文本 → 原文字符串（单文件与总量都有上限）
 *
 * 导入历史里没有本地原件的附件会跳过，不影响文字提问。
 */
export const buildOpenAIFilePayloads = async (
  messages: MessageParam[],
  files: FileAttachment[],
  signal: AbortSignal
): Promise<OpenAIFilePayloadMap> => {
  const requested = new Set<string>()
  for (const message of messages) {
    if (message.role !== 'user' || typeof message.content === 'string') {
      continue
    }
    for (const block of message.content) {
      if (block.type === 'image' || block.type === 'document') {
        requested.add(block.source.file_id)
      }
    }
  }
  if (requested.size === 0) {
    return new Map()
  }

  const byId = new Map<string, FileAttachment>()
  for (const file of files) {
    byId.set(file.id, file)
    if (file.serverId) {
      byId.set(file.serverId, file)
    }
  }
  const unique = new Map<string, FileAttachment>()
  for (const id of requested) {
    const file = byId.get(id)
    if (file) {
      unique.set(file.id, file)
    }
  }

  const payloads = new Map<string, OpenAIFilePayload>()
  let totalText = 0
  for (const file of unique.values()) {
    throwIfAborted(signal)
    if (file.isImage) {
      if (!isOpenAIImageName(file.name, file.mimeType)) {
        continue
      }
    } else if (!isOpenAITextName(file.name, file.mimeType)) {
      continue
    }

    const blob = await loadFile(file.id).catch(() => undefined)
    if (!blob) {
      continue
    }

    let payload: OpenAIFilePayload | null = null
    if (file.isImage) {
      const dataUrl = await imageToDataUrl(blob, signal).catch(() => null)
      if (dataUrl) {
        payload = { kind: 'image', name: file.name, dataUrl }
      }
    } else {
      const text = await blob.text()
      // 含 NUL 的通常不是 UTF-8 文本，避免把二进制乱码塞进上下文
      if (text.includes('\u0000')) {
        continue
      }
      const remaining = MAX_TOTAL_TEXT_CHARS - totalText
      if (remaining <= 0) {
        continue
      }
      let content = text
      let truncated = false
      if (content.length > MAX_TEXT_CHARS) {
        content = content.slice(0, MAX_TEXT_CHARS)
        truncated = true
      }
      if (content.length > remaining) {
        content = content.slice(0, remaining)
        truncated = true
      }
      totalText += content.length
      payload = {
        kind: 'text',
        name: file.name,
        text: content + (truncated ? '\n\n（附件内容过长，已截断）' : ''),
      }
    }

    if (payload) {
      payloads.set(file.id, payload)
      if (file.serverId) {
        payloads.set(file.serverId, payload)
      }
    }
  }
  return payloads
}
