/** 原生壳暴露的保存接口；普通浏览器里不存在。 */
type NativeFileBridge = {
  beginSave: (name: string) => boolean
  appendSave: (base64: string) => boolean
  endSave: () => string
  abortSave: () => void
}

const nativeFileBridge = (): NativeFileBridge | undefined =>
  (window as unknown as { DSChatNative?: NativeFileBridge }).DSChatNative

const BASE64_CHUNK = 0x8000

const toBase64 = (bytes: Uint8Array): string => {
  let binary = ''
  for (let index = 0; index < bytes.length; index += BASE64_CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(index, index + BASE64_CHUNK))
  }
  return btoa(binary)
}

/** 浏览器回退：触发一次普通下载。 */
const browserDownload = (name: string, blob: Blob) => {
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = name
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
}

/**
 * 保存 Blob。Android 壳里把字节直接写进系统下载目录并返回保存名称；
 * 浏览器里触发下载并返回 null。
 * 每次发送的字节数取 3 的倍数，避免分片各自的 base64 填充破坏拼接。
 */
export const saveFile = async (name: string, blob: Blob): Promise<string | null> => {
  const bridge = nativeFileBridge()
  if (!bridge?.beginSave) {
    browserDownload(name, blob)
    return null
  }
  if (!bridge.beginSave(name)) {
    throw new Error('cannot open destination')
  }
  let pending = new Uint8Array(0)
  let ok = false
  try {
    const reader = blob.stream().getReader()
    for (;;) {
      const { done, value } = await reader.read()
      if (done) {
        break
      }
      if (!value?.length) {
        continue
      }
      const merged = new Uint8Array(pending.length + value.length)
      merged.set(pending)
      merged.set(value, pending.length)
      const aligned = merged.length - (merged.length % 3)
      if (aligned && !bridge.appendSave(toBase64(merged.subarray(0, aligned)))) {
        throw new Error('write failed')
      }
      pending = merged.slice(aligned)
    }
    if (pending.length && !bridge.appendSave(toBase64(pending))) {
      throw new Error('write failed')
    }
    const result = bridge.endSave()
    if (result.startsWith('ERR:')) {
      throw new Error(result.slice(4))
    }
    ok = true
    return result
  } finally {
    if (!ok) {
      bridge.abortSave()
    }
  }
}
