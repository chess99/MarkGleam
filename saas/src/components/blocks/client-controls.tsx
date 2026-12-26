import { useHydrated } from '@tanstack/react-router'
import type { ReactNode } from 'react'

// 放在交互区自己的 Suspense 边界内。正文和链接保留 SSR，表单等事件处理器就绪后再开放。
export function ClientControls({children, className = 'contents'}: { children: ReactNode; className?: string }) {
  const ready = useHydrated()
  return <fieldset className={className} disabled={!ready} aria-busy={!ready}>{children}</fieldset>
}
