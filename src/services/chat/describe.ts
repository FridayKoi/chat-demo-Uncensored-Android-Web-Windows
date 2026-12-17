import { isTranslationKey, translate } from '../../i18n/index.js'
import { classifyStatus } from '../api/errors.js'
import type { AssistantMessage } from './types.js'

export type Notice = {
  text: string
  /** response：模板答复正文样式；diagnostic：等宽字体的小框，原样打印状态；其余为红色错误提示。 */
  presentation?: 'response' | 'diagnostic'
  /** 需要用户处理的问题附带的操作 */
  action?: 'apiKey' | 'topUp'
  /** 原始错误详情，默认折叠，便于排查服务商私有 code */
  detail?: string
}

const getTemplateText = (reply: AssistantMessage) =>
  reply.blocks
    .map((block) => (block.type === 'text' && block.isTemplate ? block.text : ''))
    .join('')

const buildErrorDetail = (error: NonNullable<AssistantMessage['error']>): string | undefined => {
  const lines: string[] = []
  if (error.status !== undefined) {
    lines.push(`HTTP ${error.status}`)
  }
  if (error.type) {
    lines.push(`type: ${error.type}`)
  }
  if (error.code) {
    lines.push(`code: ${error.code}`)
  }
  if (error.message) {
    lines.push(`message: ${error.message}`)
  }
  const raw = error.raw?.trim()
  if (raw && raw !== error.message) {
    lines.push(`raw: ${raw.slice(0, 4000)}`)
  }
  return lines.length > 0 ? lines.join('\n') : undefined
}

/** 回复出错或未正常结束时展示的提示 */
export const describeReply = (reply: AssistantMessage): Notice | null => {
  if (reply.status === 'error' && reply.error) {
    const { kind, status, localMessage } = reply.error
    const detail = buildErrorDetail(reply.error)
    // 导入的历史可能来自不同版本；不识别的文案沿用保存时的原文。
    const message =
      localMessage && isTranslationKey(localMessage.key)
        ? translate(localMessage.key, localMessage.params)
        : reply.error.message
    // 历史补传错误刷新后仍需说明原因，恢复沿用附件卡片或重新生成。
    if (kind === 'upload') {
      return { text: message || translate('uploadFileStatusFailed'), detail }
    }
    if (kind === 'network') {
      return { text: translate('commonNetworkErrorToast'), detail }
    }
    switch (classifyStatus(status)) {
      case 'unauthorized':
        return { text: translate('replyInvalidApiKey'), action: 'apiKey', detail }
      case 'insufficientBalance':
        return { text: translate('replyInsufficientBalance'), action: 'topUp', detail }
      case 'rateLimited':
        return { text: translate('replyRateLimited'), detail }
      case 'serverBusy':
        return { text: translate('completionServerBusyToast'), detail }
      default: {
        // 原样展示服务端返回的状态码与错误信息，便于判断是输入风控还是接口错误。
        const code = status ? `HTTP ${status}` : kind
        return message
          ? { text: `${code}: ${message}`, presentation: 'diagnostic', detail }
          : { text: code, presentation: 'diagnostic', detail }
      }
    }
  }
  const template = getTemplateText(reply)
  // 归档不带结构化错误，错误文案保存在模板中，仍按错误提示展示。
  if (reply.status === 'error' && template) {
    return { text: template }
  }
  if (reply.stopReason === 'refusal') {
    // 拒答内容不再丢弃；这里只原样展示结束原因，不再替换成固定拒答文案。
    return {
      text: reply.stopDetails
        ? `stop_reason: refusal\nstop_details: ${JSON.stringify(reply.stopDetails)}`
        : 'stop_reason: refusal',
      presentation: 'diagnostic',
    }
  }
  if (template) {
    return { text: template, presentation: 'response' }
  }
  return null
}
