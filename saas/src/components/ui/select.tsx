import type { ComponentProps } from 'react'
import { Select as BaseSelect } from '@base-ui/react/select'
import { Check, ChevronDown } from 'lucide-react'
import { cn } from '../../lib/utils'

export const Select = BaseSelect.Root
export const SelectValue = BaseSelect.Value
export function SelectTrigger({children, className, ...props}: Omit<ComponentProps<typeof BaseSelect.Trigger>, 'className'> & {className?: string}) {
  return <BaseSelect.Trigger data-slot="select-trigger" className={cn('flex min-h-10 w-full cursor-pointer items-center justify-between gap-2 rounded-control border border-input bg-card px-3 py-2 text-left disabled:opacity-50', className)} {...props}>
    {children}<BaseSelect.Icon><ChevronDown aria-hidden="true" className="size-4"/></BaseSelect.Icon>
  </BaseSelect.Trigger>
}
export function SelectContent({children, className, ...props}: Omit<ComponentProps<typeof BaseSelect.Popup>,'className'> & {className?: string}) {
  return <BaseSelect.Portal><BaseSelect.Positioner className="z-[60]" sideOffset={4} alignItemWithTrigger={false}>
    <BaseSelect.Popup data-slot="select-content" className={cn('max-h-(--available-height) min-w-(--anchor-width) overflow-auto rounded-control border border-border bg-popover p-1 text-popover-foreground shadow-paper',className)} {...props}>
      <BaseSelect.List>{children}</BaseSelect.List>
    </BaseSelect.Popup>
  </BaseSelect.Positioner></BaseSelect.Portal>
}
export function SelectItem({children, className, ...props}: Omit<ComponentProps<typeof BaseSelect.Item>,'className'> & {className?: string}) {
  return <BaseSelect.Item className={cn('flex cursor-default items-center justify-between gap-4 rounded-md px-3 py-2 data-disabled:opacity-50 data-highlighted:bg-accent data-highlighted:text-accent-foreground',className)} {...props}>
    <BaseSelect.ItemText>{children}</BaseSelect.ItemText><BaseSelect.ItemIndicator><Check aria-hidden="true" className="size-4"/></BaseSelect.ItemIndicator>
  </BaseSelect.Item>
}
