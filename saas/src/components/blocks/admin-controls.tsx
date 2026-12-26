import { useId, type ComponentProps, type ReactNode } from 'react'
import { Button } from '../ui/button'
import { Dialog, DialogContent } from '../ui/dialog'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../ui/select'
import { useUi } from '../../ui/common'

// Geometry shared by operator screens and their detail dialogs.
export const adminStyle = {
  panel: 'min-w-0 rounded-card border border-border bg-card p-6 max-[680px]:p-4',
  section: 'grid min-w-0 gap-5 rounded-card border border-border bg-card p-6 max-[680px]:p-4',
  stack: 'flex min-w-0 flex-col gap-5',
  row: 'row flex min-w-0 flex-wrap items-center justify-between gap-3 [&>*]:min-w-0',
  group: 'flex min-w-0 flex-wrap items-center gap-2.5',
  list: 'list min-w-0 divide-y divide-border [&>.row]:py-3.5',
  note: 'block text-[13px] leading-relaxed font-normal text-muted-foreground',
  label: 'grid min-w-0 gap-1.5 text-sm font-semibold',
}
export function AdminButton({variant='outline', size='sm', ...props}: ComponentProps<typeof Button>) {
  return <Button variant={variant} size={size} {...props}/>
}
export function AdminDialog({title, close, wide=false, children}: {title: string; close: () => void; wide?: boolean; children: ReactNode}) {
  const { t, toast } = useUi()
  return <Dialog open onOpenChange={open => { if (!open) close() }}>
    <DialogContent title={title} closeLabel={t('关闭','Close')} className={wide ? 'w-[min(92vw,800px)]' : undefined}>
      {children}
      {toast && <small role="status" className="text-accent-foreground">{toast}</small>}
    </DialogContent>
  </Dialog>
}
export function AdminSelect({label, name, value, options, onChange, disabled, hideLabel=false}: {
  label: string; name?: string; value: string; options: {value:string; label:string}[];
  onChange: (value:string) => void; disabled?: boolean; hideLabel?: boolean
}) {
  const id = useId()
  return <div className={adminStyle.label}>
    <span id={id} className={hideLabel ? 'sr-only' : undefined}>{label}</span>
    <Select name={name} value={value} items={options} disabled={disabled} onValueChange={next => { if (next !== null) onChange(next) }}>
      <SelectTrigger aria-labelledby={id} className="min-w-0 font-normal"><SelectValue/></SelectTrigger>
      <SelectContent>{options.map(option => <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>)}</SelectContent>
    </Select>
  </div>
}
