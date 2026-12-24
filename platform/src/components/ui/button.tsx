import type { ComponentProps } from 'react'
import { clsx } from 'clsx'

export type ButtonVariant = 'default' | 'outline' | 'secondary' | 'ghost' | 'destructive'
type Size = 'default' | 'sm' | 'icon'

export function buttonVariants({variant = 'default', size = 'default', className}: {variant?: ButtonVariant; size?: Size; className?: string} = {}) {
  return clsx('tb-button', 'tb-button-' + variant, 'tb-button-' + size + '-size', className)
}

export function Button({className, variant, size, ...props}: ComponentProps<'button'> & {variant?: ButtonVariant; size?: Size; className?: string}) {
  return <button type="button" data-slot="button" className={buttonVariants({variant, size, className})} {...props} />
}
