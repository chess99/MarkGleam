import type { ComponentProps } from 'react'
import { Switch as Base } from '@base-ui/react/switch'

export function Switch({label,...props}:{label:string} & Omit<ComponentProps<typeof Base.Root>,'children'|'className'>) {
  return <Base.Root aria-label={label} {...props} className="inline-flex h-6 w-10 cursor-pointer items-center rounded-full border border-input bg-muted p-0.5 data-checked:bg-primary data-disabled:opacity-50">
    <Base.Thumb className="size-4 rounded-full bg-current text-muted-foreground transition-transform data-checked:translate-x-4 data-checked:text-primary-foreground" />
  </Base.Root>
}
