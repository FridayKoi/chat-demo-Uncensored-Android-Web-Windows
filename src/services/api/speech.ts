import { ApiError, request } from './client.js'
import { getDeepSeekProvider, toolsBaseUrlFor } from '../settings.js'

/**
 * 语音合成接口（DeepSeek /v1/tools/tts）：返回音频字节流（产出首帧后即返回 200），
 * 鉴权用 Authorization: Bearer。固定走 DeepSeek 官方服务商，与当前聊天模型无关。
 */
const deepSeekTools = () => {
  const provider = getDeepSeekProvider()
  if (!provider) {
    throw new ApiError('protocol', { key: 'deepseekToolsUnavailable' })
  }
  return { base: toolsBaseUrlFor(provider), apiKey: provider.apiKey }
}

export type TtsVoice = 'stella' | 'tide'

/** TTS 输出的裸 PCM 参数：24kHz、单声道、16-bit 小端 */
export const TTS_SAMPLE_RATE = 24000

/** 语音合成：返回裸 PCM 字节流；服务端默认过滤代码块、表格、引用标记与长公式 */
export const synthesize = async (
  text: string,
  voice: TtsVoice,
  signal: AbortSignal
): Promise<ReadableStream<Uint8Array>> => {
  const tools = deepSeekTools()
  const response = await request(`${tools.base}/tts`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${tools.apiKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ text, voice_id: voice, format: 'pcm', filter_markdown: true }),
    signal,
  })
  if (!response.body) {
    throw new ApiError('protocol', await response.text())
  }
  return response.body
}
