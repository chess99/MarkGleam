import { create } from 'zustand'
import type { ThemeId } from '../types'

// 仅当前标签页预览，保留用户此前的免费样式和持久化设置。
interface Preview {
  theme?: ThemeId
  gradient?: number
  gradientStrength?: number
  gradientAngle?: number
}
export const useStylePreview = create<Preview>(() => ({}))
export const endStylePreview = () => useStylePreview.setState({}, true)
export const previewActive = (state: Preview) =>
  Boolean(state.theme) || state.gradient !== undefined
