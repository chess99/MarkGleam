import { useRef } from 'react'
import { AlertDialog } from '@base-ui/react/alert-dialog'
import { Button } from './button'

export default function ConfirmDialog({message, en, trigger, answer}: {message: string; en: boolean; trigger: HTMLElement | null; answer: (allow: boolean) => void}) {
  const cancel = useRef<HTMLButtonElement>(null)
  return <AlertDialog.Root open onOpenChange={open => { if (!open) answer(false) }}>
    <AlertDialog.Portal>
      <AlertDialog.Backdrop className="fixed inset-0 z-[70] bg-black/40" />
      <AlertDialog.Popup initialFocus={cancel} finalFocus={() => trigger?.isConnected ? trigger : true}
        className="fixed left-1/2 top-1/2 z-[71] grid max-h-[90dvh] w-[min(92vw,28rem)] -translate-1/2 gap-4 overflow-auto rounded-[19px] border border-border bg-card p-6 text-card-foreground shadow-xl">
        <AlertDialog.Title className="text-xl font-bold">{en ? 'Confirm action' : '操作确认'}</AlertDialog.Title>
        <AlertDialog.Description className="text-sm leading-relaxed text-muted-foreground">{message}</AlertDialog.Description>
        <div className="flex justify-end gap-2">
          <Button variant="outline" ref={cancel} onClick={() => answer(false)}>{en ? 'Cancel' : '取消'}</Button>
          <Button onClick={() => answer(true)}>{en ? 'Confirm' : '确认'}</Button>
        </div>
      </AlertDialog.Popup>
    </AlertDialog.Portal>
  </AlertDialog.Root>
}
