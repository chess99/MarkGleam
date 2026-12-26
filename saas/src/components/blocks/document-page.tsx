import type { ReactNode } from 'react'
import { clsx } from 'clsx'

export const pageStyle = 'mx-auto flex w-full max-w-[1120px] min-w-0 flex-col gap-6 px-7 pt-10 pb-20 max-[600px]:gap-5 max-[600px]:px-4 max-[600px]:pt-6'
export const titleStyle = 'text-[28px] leading-tight font-bold tracking-[-.04em] max-[600px]:text-2xl'
export const paperStyle = 'min-w-0 rounded-card border border-border bg-card p-6 max-[600px]:p-5'
export function DocumentPage({title, action, children}: {title: string; action?: ReactNode; children: ReactNode}) {
  return <main className={pageStyle}>
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h1 className={titleStyle}>{title}</h1>{action}
    </div>
    {children}
  </main>
}
export const documentPanel = clsx(paperStyle, 'grid gap-6 px-9 py-8 max-[720px]:p-5')
