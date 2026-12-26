import type { ComponentProps } from 'react'
import { clsx } from 'clsx'

type Tone = 'neutral' | 'accent' | 'success' | 'danger'
const colors = { neutral:'bg-muted text-muted-foreground', accent:'bg-accent text-accent-foreground', success:'bg-success/10 text-success', danger:'bg-destructive/10 text-destructive' }
export function Badge({tone = 'neutral', className, ...props}: ComponentProps<'span'> & {tone?: Tone}) {
  return <span data-slot="badge" className={clsx('inline-flex w-fit items-center rounded-full px-2.5 py-1 text-xs leading-tight font-semibold', colors[tone], className)} {...props}/>
}
export function Alert({tone = 'neutral', className, ...props}: ComponentProps<'div'> & {tone?: Tone}) {
  return <div data-slot="alert" role={tone === 'danger' ? 'alert' : 'status'} className={clsx('rounded-control border border-current/20 p-3 text-sm', colors[tone], className)} {...props}/>
}
