import type { ReactNode } from 'react'
import { Dialog, DialogContent } from '../ui/dialog'

export default function AppDialog({title, closeLabel, close, children, wide, message}: {title: string; closeLabel: string; close: () => void; children: ReactNode; wide: boolean; message: string}) {
  return <Dialog open onOpenChange={open => { if (!open) close() }}>
    <DialogContent title={title} closeLabel={closeLabel} className={wide ? 'w-[min(92vw,800px)]' : undefined}>
      <div className="grid min-w-0 gap-5">{children}</div>
      {message && <small role="status" className="text-sm text-accent-foreground">{message}</small>}
    </DialogContent>
  </Dialog>
}
