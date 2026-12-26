import type { ReactNode } from 'react'
import { Dialog, DialogContent } from './dialog'

// Pair with DialogTrigger where available; DialogContent supplies focus trapping and escape handling.
export function Sheet({title,closeLabel,open,onOpenChange,children,trigger}:{title:string;closeLabel:string;open:boolean;onOpenChange:(open:boolean)=>void;children:ReactNode;trigger?:ReactNode}) {
  return <Dialog open={open} onOpenChange={onOpenChange}>{trigger}
    <DialogContent title={title} closeLabel={closeLabel} className="inset-y-0 right-0 left-auto h-dvh max-h-dvh w-[min(92vw,26rem)] translate-0 content-start rounded-none">{children}</DialogContent>
  </Dialog>
}
