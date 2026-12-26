import type { ReactElement, ReactNode } from 'react'
import { Tooltip as Base } from '@base-ui/react/tooltip'

// Pass a focusable trigger with its own accessible name; tooltip text is supplementary.
export function Tooltip({trigger,children}:{trigger:ReactElement;children:ReactNode}) {
  return <Base.Provider><Base.Root><Base.Trigger render={trigger} />
    <Base.Portal><Base.Positioner sideOffset={6} className="z-[72]"><Base.Popup className="max-w-xs rounded-md bg-foreground px-2 py-1 text-xs text-background">{children}</Base.Popup></Base.Positioner></Base.Portal>
  </Base.Root></Base.Provider>
}
