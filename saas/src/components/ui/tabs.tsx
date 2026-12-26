import type { ComponentProps } from 'react'
import { Tabs as BaseTabs } from '@base-ui/react/tabs'
import { cn } from '../../lib/utils'

export const Tabs = BaseTabs.Root
export function TabsList({className, ...props}: Omit<ComponentProps<typeof BaseTabs.List>,'className'> & {className?: string}) {
  return <BaseTabs.List data-slot="tabs-list" className={cn('flex max-w-full gap-1 overflow-auto rounded-control bg-muted p-1',className)} {...props}/>
}
export function TabsTrigger({className, ...props}: Omit<ComponentProps<typeof BaseTabs.Tab>,'className'> & {className?: string}) {
  return <BaseTabs.Tab className={cn('shrink-0 cursor-pointer rounded-md px-3 py-2 text-muted-foreground disabled:opacity-50 data-active:bg-card data-active:text-foreground data-active:shadow-paper',className)} {...props}/>
}
export function TabsContent({className, ...props}: Omit<ComponentProps<typeof BaseTabs.Panel>,'className'> & {className?: string}) {
  return <BaseTabs.Panel className={cn('min-w-0 py-3',className)} {...props}/>
}
