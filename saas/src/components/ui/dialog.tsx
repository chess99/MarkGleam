import type { ComponentProps, ReactNode } from 'react'
import { Dialog as BaseDialog } from '@base-ui/react/dialog'
import { X } from 'lucide-react'
import { cn } from '../../lib/utils'
import { buttonVariants } from './button'

export const Dialog = BaseDialog.Root
export const DialogTrigger = BaseDialog.Trigger
export const DialogClose = BaseDialog.Close
export const DialogDescription = BaseDialog.Description

export function DialogContent({title, closeLabel, message, children, className, ...props}: Omit<ComponentProps<typeof BaseDialog.Popup>, 'title'|'className'> & {title: ReactNode; closeLabel: string; message?: string; className?: string}) {
  return <BaseDialog.Portal>
    <BaseDialog.Backdrop className="fixed inset-0 z-40 bg-black/35 backdrop-blur-[4px]" />
    <BaseDialog.Popup data-slot="dialog-content" className={cn('peer fixed top-1/2 left-1/2 z-50 grid max-h-[90dvh] w-[min(92vw,480px)] -translate-1/2 gap-5 overflow-y-auto overscroll-contain rounded-[19px] border border-border bg-card p-6 text-card-foreground shadow-xl', className)} {...props}>
      <div className="flex items-start justify-between gap-4">
        <BaseDialog.Title className="text-xl leading-snug font-bold tracking-tight">{title}</BaseDialog.Title>
        <BaseDialog.Close aria-label={closeLabel} title={closeLabel} className={buttonVariants({variant:'ghost',size:'icon',className:'-mt-1 -mr-1'})}><X aria-hidden="true"/></BaseDialog.Close>
      </div>
      {children}
      {message && <small role="status" className="sr-only">{message}</small>}
    </BaseDialog.Popup>
    {message && <div aria-hidden="true" className="pointer-events-none fixed bottom-6 left-1/2 z-[55] w-max max-w-[92vw] -translate-x-1/2 rounded-xl bg-foreground px-4 py-3 text-sm text-card shadow-paper peer-data-[nested-dialog-open]:hidden">{message}</div>}
  </BaseDialog.Portal>
}
