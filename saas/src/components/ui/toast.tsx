import { X } from 'lucide-react'
import { Button } from './button'

export function Toast({message, closeLabel, dismiss}: {message:string;closeLabel:string;dismiss:()=>void}) {
  return <div role="status" className="toast fixed bottom-6 left-1/2 z-30 flex max-w-[95vw] -translate-x-1/2 items-center gap-3 rounded-xl bg-foreground py-2 pr-2 pl-4 text-card shadow-paper">
    {message}<Button variant="ghost" size="icon" className="text-card hover:bg-card/15 hover:text-card" aria-label={closeLabel} onClick={dismiss}><X aria-hidden="true"/></Button>
  </div>
}
