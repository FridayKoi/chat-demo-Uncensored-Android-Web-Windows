/**
 * 多选模式的返回键接管：Sider 进入多选时注册，Android 返回键先收起多选。
 * 返回 true 表示这次返回已被消费。
 */
type BackHandler = () => boolean

let handler: BackHandler | null = null

export const registerSiderSelectionBack = (next: BackHandler | null) => {
  handler = next
}

export const handleSiderSelectionBack = (): boolean => handler?.() ?? false
