/**
 * 开源发布前修改这里：填入实际 GitHub 仓库地址（不要带末尾斜杠），
 * 例如 'https://github.com/your-name/ds-chat'。
 * 留空时「关于」页只显示上游项目入口；填上后自动生成仓库 / Releases / Issues / 许可链接。
 */
export const GITHUB_REPO = 'https://github.com/FridayKoi/chat-demo-Uncensored-Android-Web-Windows'

/** 上游项目：DeepSeek 官方开源的 chat-demo（MIT）。 */
export const UPSTREAM_REPO = 'https://github.com/deepseek-ai/chat-demo'

/** 作者个人 GitHub 主页；留空时关于页不显示「作者主页」入口。 */
export const AUTHOR_URL = 'https://github.com/FridayKoi'

type NativeHost = {
  DSChatNative?: { getVersion?: () => string; getVersionCode?: () => number | string }
}

/**
 * 版本号：Android 壳优先读取 APK 的 versionName（通过 DSChatNative.getVersion），
 * 网页与 Electron 回退到构建时写入 index.html 的 application-version meta。
 */
export const getAppVersion = (): string => {
  if (typeof window !== 'undefined') {
    const native = (window as Window & NativeHost).DSChatNative
    if (typeof native?.getVersion === 'function') {
      try {
        const value = native.getVersion()
        if (value) {
          return String(value).trim()
        }
      } catch {
        // 桥调用失败时继续读 meta
      }
    }
  }
  if (typeof document === 'undefined') {
    return ''
  }
  return (
    document
      .querySelector('meta[name="application-version"]')
      ?.getAttribute('content')
      ?.trim() ?? ''
  )
}

/**
 * Android versionCode（用于检查更新）；网页与桌面壳没有原生 versionCode，返回 0。
 */
export const getAppVersionCode = (): number => {
  if (typeof window === 'undefined') {
    return 0
  }
  const native = (window as Window & NativeHost).DSChatNative
  if (typeof native?.getVersionCode !== 'function') {
    return 0
  }
  try {
    const code = Number(native.getVersionCode())
    return Number.isFinite(code) && code > 0 ? code : 0
  } catch {
    return 0
  }
}

const repo = GITHUB_REPO.replace(/\/+$/, '')

export const aboutLinks = repo
  ? {
      repo,
      releases: `${repo}/releases`,
      issues: `${repo}/issues`,
      license: `${repo}/blob/main/LICENSE`,
    }
  : null
