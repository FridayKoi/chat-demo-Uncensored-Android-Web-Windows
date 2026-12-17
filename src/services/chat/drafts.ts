import { create } from 'zustand'
import type { TranslationMessage } from '../../i18n/index.js'
import { createId } from '../../utils/id.js'
import {
  cancelUpload,
  isImage,
  isOpenAIAttachmentSupported,
  markAttachmentLocal,
  resolveMimeType,
  uploadAttachment,
  validateFiles,
  type UploadTask,
} from '../attachments.js'
import { isOpenAIProtocol, type ProviderProtocol, type ThinkingEffort } from '../settings.js'
import type { FileAttachment } from './types.js'

export type DraftAttachment = {
  /** 本地标识，也是 IndexedDB 原件与上传任务的 key */
  id: string
  file: File
  isImage: boolean
}

type Draft = {
  text: string
  attachments: DraftAttachment[]
  /** 新对话在创建会话前选择的系统提示词；null/undefined 表示跟随全局默认 */
  systemPromptId?: string | null
  /** 新对话创建前选择的模型；创建会话时写入 session.providerId */
  providerId?: string | null
  /** 新对话创建前选择的思考强度；创建会话时写入 session.thinkingEffort */
  thinkingEffort?: ThinkingEffort | null
}

export const EMPTY_DRAFT: Draft = { text: '', attachments: [] }

/** 草稿只保存在本次页面的内存中，独立于会话详情缓存；null 是新对话的草稿。 */
export const useDrafts = create<{ drafts: Map<string | null, Draft> }>(() => ({
  drafts: new Map(),
}))

export const getDraft = (sessionId: string | null): Draft =>
  useDrafts.getState().drafts.get(sessionId) ?? EMPTY_DRAFT

const updateDraft = (sessionId: string | null, update: (draft: Draft) => Draft) =>
  useDrafts.setState((state) => {
    const draft = update(state.drafts.get(sessionId) ?? EMPTY_DRAFT)
    const drafts = new Map(state.drafts)
    if (
      draft.text ||
      draft.attachments.length > 0 ||
      draft.systemPromptId ||
      draft.providerId ||
      draft.thinkingEffort
    ) {
      drafts.set(sessionId, draft)
    } else {
      drafts.delete(sessionId)
    }
    return { drafts }
  })

export const setDraftText = (sessionId: string | null, text: string) =>
  updateDraft(sessionId, (draft) => ({ ...draft, text }))

/** 新对话创建会话前先记住要用的系统提示词；发送时由 sendMessage 写进会话。 */
export const setDraftSystemPrompt = (sessionId: string | null, systemPromptId: string | null) =>
  updateDraft(sessionId, (draft) => ({ ...draft, systemPromptId }))

/** 新对话创建前切换模型/思考强度，发送时写进新会话。 */
export const setDraftProvider = (sessionId: string | null, providerId: string) =>
  updateDraft(sessionId, (draft) => ({ ...draft, providerId }))

export const setDraftThinkingEffort = (sessionId: string | null, thinkingEffort: ThinkingEffort) =>
  updateDraft(sessionId, (draft) => ({ ...draft, thinkingEffort }))

const upload = (attachment: DraftAttachment, apiKey: string, protocol: ProviderProtocol) => {
  // OpenAI 家族协议（Chat Completions / Responses）附件随请求体本地编码，不经过 DeepSeek Files API。
  if (isOpenAIProtocol(protocol)) {
    markAttachmentLocal(attachment.id)
    return
  }
  // 上传任务负责记录错误，输入框的附件卡片展示失败及重试入口。
  void uploadAttachment(
    apiKey,
    attachment.id,
    attachment.file,
    attachment.file.name,
    attachment.isImage
  ).catch(() => {})
}

/** 整批校验通过后才加入草稿并开始上传。 */
export const addDraftFiles = (
  sessionId: string | null,
  files: File[],
  apiKey: string,
  protocol: ProviderProtocol
): TranslationMessage | null => {
  if (files.length === 0) {
    return null
  }
  const error = validateFiles(files, getDraft(sessionId).attachments.length, isOpenAIProtocol(protocol))
  if (error) {
    return error
  }
  const added = files.map(
    (file): DraftAttachment => ({
      id: createId(),
      file,
      isImage: isImage(resolveMimeType(file)),
    })
  )
  updateDraft(sessionId, (draft) => ({ ...draft, attachments: [...draft.attachments, ...added] }))
  added.forEach((attachment) => upload(attachment, apiKey, protocol))
  return null
}

export const retryDraftAttachment = (
  sessionId: string | null,
  attachmentId: string,
  apiKey: string,
  protocol: ProviderProtocol
) => {
  const attachment = getDraft(sessionId).attachments.find((item) => item.id === attachmentId)
  if (attachment) {
    upload(attachment, apiKey, protocol)
  }
}

/**
 * 发送按钮和实际提交共用规则：有内容，且附件可发送。
 * Anthropic 协议要求全部附件已上传出 serverId；OpenAI 协议直接使用本地原件。
 */
export const prepareDraftMessage = (
  draft: Draft,
  tasks: Record<string, UploadTask>,
  protocol: ProviderProtocol
) => {
  const text = draft.text.trim()
  if (!text && draft.attachments.length === 0) {
    return null
  }
  const openAI = isOpenAIProtocol(protocol)
  const files: (FileAttachment & { serverId: string | null; blob: Blob })[] = []
  for (const attachment of draft.attachments) {
    const task = tasks[attachment.id]
    let serverId: string | null = null
    if (openAI) {
      // 不支持的文档不能悄悄丢掉，等协议切换的 effect 移除并提示。
      if (!isOpenAIAttachmentSupported(attachment.file)) {
        return null
      }
      // 之前可能已上传过（例如从 Anthropic 切过来），有就带上，没有就用本地 id。
      serverId = task?.status === 'done' ? task.serverId : null
    } else {
      if (task?.status !== 'done' || !task.serverId) {
        return null
      }
      serverId = task.serverId
    }
    files.push({
      id: attachment.id,
      serverId,
      name: attachment.file.name,
      size: attachment.file.size,
      isImage: attachment.isImage,
      mimeType: resolveMimeType(attachment.file),
      blob: attachment.file,
    })
  }
  return { text, files }
}

export const removeDraftAttachment = (sessionId: string | null, attachmentId: string) => {
  const attachment = getDraft(sessionId).attachments.find((item) => item.id === attachmentId)
  if (!attachment) {
    return
  }
  cancelUpload(attachment.id)
  updateDraft(sessionId, (draft) => ({
    ...draft,
    attachments: draft.attachments.filter((item) => item.id !== attachmentId),
  }))
}

/** 发送成功后原件与 serverId 已交给会话，保留上传完成态。 */
export const clearSentDraft = (sessionId: string | null) => {
  updateDraft(sessionId, () => EMPTY_DRAFT)
}

/** 删除会话或替换历史成功后，释放尚未发送的草稿及上传任务。 */
export const clearDraft = (sessionId: string | null) => {
  getDraft(sessionId).attachments.forEach((attachment) => cancelUpload(attachment.id))
  updateDraft(sessionId, () => EMPTY_DRAFT)
}

export const clearAllDrafts = () => {
  for (const draft of useDrafts.getState().drafts.values()) {
    draft.attachments.forEach((attachment) => cancelUpload(attachment.id))
  }
  useDrafts.setState({ drafts: new Map() })
}
