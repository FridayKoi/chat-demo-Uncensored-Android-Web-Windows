import { aboutLinks, getAppVersionCode } from '../app/appInfo.js'

export type UpdateManifest = {
  versionName?: string
  versionCode?: number
  notes?: string
  apkUrl?: string
  releaseUrl?: string
}

export type UpdateCheckResult =
  | { status: 'latest'; manifest: UpdateManifest }
  | { status: 'available'; manifest: UpdateManifest }
  | { status: 'error' }

/**
 * 版本清单的拉取顺序：jsDelivr CDN 优先（国内通常比 GitHub 直连稳），
 * 再回退 fastly jsDelivr 与 GitHub raw；每个源单独超时，全部失败返回 error。
 */
const updateManifestUrls = (): string[] => {
  const repo = aboutLinks?.repo
  if (!repo) {
    return []
  }
  const match = repo.match(/^https:\/\/github\.com\/([^/]+)\/([^/]+?)\/?$/i)
  if (!match) {
    return []
  }
  const [, owner, name] = match
  const path = `${owner}/${name}@main/update.json`
  return [
    `https://cdn.jsdelivr.net/gh/${path}`,
    `https://fastly.jsdelivr.net/gh/${path}`,
    `https://raw.githubusercontent.com/${owner}/${name}/main/update.json`,
  ]
}

const fetchManifest = async (url: string, timeoutMs: number): Promise<UpdateManifest> => {
  const controller = new AbortController()
  const timer = window.setTimeout(() => controller.abort(), timeoutMs)
  try {
    const response = await fetch(url, { signal: controller.signal, cache: 'no-store' })
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`)
    }
    return (await response.json()) as UpdateManifest
  } finally {
    window.clearTimeout(timer)
  }
}

/** 检查 update.json 中的 versionCode 是否高于当前 APK 的 versionCode。 */
export const checkForUpdate = async (): Promise<UpdateCheckResult> => {
  const currentCode = getAppVersionCode()
  const urls = updateManifestUrls()
  if (currentCode <= 0 || urls.length === 0) {
    return { status: 'error' }
  }
  for (const url of urls) {
    try {
      const manifest = await fetchManifest(url, 5000)
      const latestCode = Number(manifest.versionCode)
      if (!Number.isFinite(latestCode) || latestCode <= 0) {
        continue
      }
      return {
        status: latestCode > currentCode ? 'available' : 'latest',
        manifest,
      }
    } catch {
      // 尝试下一个源
    }
  }
  return { status: 'error' }
}
