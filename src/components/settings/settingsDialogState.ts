import { create } from 'zustand'
import { hasApiKey, hasApiKeyForProvider, type Provider } from '../../services/settings.js'

/** 设置弹窗的分组：通用设置 / 服务商 / 系统提示词 / 数据管理 / 字体大小 / 关于 */
export type SettingsSection = 'general' | 'providers' | 'prompts' | 'data' | 'font' | 'about'

/** 移动端设置内的页面层级；home 是分组卡片首页。 */
export type SettingsPage =
  | 'home'
  | 'providers'
  | 'prompts'
  | 'font'
  | 'provider-edit'
  | 'prompt-edit'
  | 'about'
  | 'about-privacy'
  | 'about-disclaimer'

const pageForSection = (section: SettingsSection): SettingsPage =>
  section === 'providers'
    ? 'providers'
    : section === 'prompts'
      ? 'prompts'
      : section === 'font'
        ? 'font'
        : section === 'about'
          ? 'about'
          : 'home'

/** 设置页在 URL 上的标记；移动端是独立页，返回键/浏览器返回都靠它回退。 */
export const SETTINGS_HASH = '#settings'

/** 设置页：侧边栏底部、没有 API Key 时的操作与 401 提示都可以打开；section 为打开时选中的分组 */
export const useSettingsDialog = create(() => ({
  open: false,
  section: 'general' as SettingsSection,
  page: 'home' as SettingsPage,
  /** 当前编辑的服务商/提示词 id；null 表示新建 */
  editId: null as string | null,
}))

export const openSettings = (section: SettingsSection) => {
  const wasOpen = useSettingsDialog.getState().open
  useSettingsDialog.setState({
    open: true,
    section,
    page: pageForSection(section),
    editId: null,
  })
  if (
    typeof location !== 'undefined' &&
    !wasOpen &&
    location.hash !== SETTINGS_HASH
  ) {
    // 独立页面：写一条历史记录，Android 返回键和浏览器返回都能回到上一页。
    history.pushState({ settings: true }, '', SETTINGS_HASH)
  }
}

export const setSettingsPage = (page: SettingsPage) => {
  useSettingsDialog.setState({ page, editId: null })
}

/** 打开服务商编辑页；id 为空表示新建。 */
export const editProvider = (id: string | null) => {
  useSettingsDialog.setState({ page: 'provider-edit', editId: id })
}

/** 打开系统提示词编辑页；id 为空表示新建。 */
export const editPrompt = (id: string | null) => {
  useSettingsDialog.setState({ page: 'prompt-edit', editId: id })
}

/**
 * 设置内返回：编辑页先回列表；二级页回首页；返回 true 表示已消费本次返回。
 * Android 返回键和界面返回箭头共用，避免在二级页直接退出设置。
 */
export const settingsBack = () => {
  const { open, page } = useSettingsDialog.getState()
  if (!open || page === 'home') {
    return false
  }
  if (page === 'provider-edit') {
    useSettingsDialog.setState({ page: 'providers', editId: null })
    return true
  }
  if (page === 'prompt-edit') {
    useSettingsDialog.setState({ page: 'prompts', editId: null })
    return true
  }
  if (page === 'about-privacy' || page === 'about-disclaimer') {
    useSettingsDialog.setState({ page: 'about' })
    return true
  }
  useSettingsDialog.setState({ page: 'home' })
  return true
}

export const closeSettings = () => {
  useSettingsDialog.setState({ open: false, page: 'home', editId: null })
  if (typeof location !== 'undefined' && location.hash === SETTINGS_HASH) {
    // 界面返回时移出历史；由 hashchange 触发时 hash 已经变了，不会重复后退。
    history.back()
  }
}

/** 没有可用 API Key 时打开设置并选中「服务商」，返回是否已有 Key */
export const ensureApiKey = () => {
  if (hasApiKey()) {
    return true
  }
  openSettings('providers')
  return false
}

/** 会话级服务商没有 Key 时同样打开服务商设置。 */
export const ensureProviderApiKey = (provider?: Provider | null) => {
  if (hasApiKeyForProvider(provider)) {
    return true
  }
  openSettings('providers')
  return false
}
