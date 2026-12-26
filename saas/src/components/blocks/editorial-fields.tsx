import { useId, type ComponentProps } from 'react'
import { Search } from 'lucide-react'
import { Input } from '../ui/input'
import { Select, SelectTrigger, SelectValue, SelectContent, SelectItem } from '../ui/select'

export const fieldLabel = 'grid min-w-0 gap-1.5 text-sm font-semibold'
export const fileStyle = 'cursor-pointer text-sm font-normal file:mr-3 file:rounded-md file:bg-muted file:px-3 file:py-1 file:font-medium file:text-foreground'
export function SearchField({label, ...props}: Omit<ComponentProps<'input'>, 'type'> & {label: string}) {
  return <div className="relative min-w-0">
    <Search aria-hidden="true" className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"/>
    <Input type="search" aria-label={label} className="ps-10" {...props}/>
  </div>
}

type Choice = { label: string; value: string }
export function ChoiceField({label, choices, name, value, defaultValue, change, hideLabel, placeholder, disabled, required, hint}: {
  label: string; choices: Choice[]; name?: string; value?: string; defaultValue?: string;
  change?: (value: string) => void; hideLabel?: boolean; placeholder?: string; disabled?: boolean; required?: boolean; hint?: string
}) {
  const labelId = useId()
  return <div className={fieldLabel}>
    <span id={labelId} className={hideLabel ? 'sr-only' : undefined}>{label}</span>
    <Select<string> name={name} required={required} disabled={disabled} items={choices} value={value} defaultValue={defaultValue}
      onValueChange={v => { if (v !== null) change?.(v) }}>
      <SelectTrigger aria-labelledby={labelId} aria-describedby={hint ? labelId+'-hint' : undefined} className="min-w-0 font-normal">
        <SelectValue placeholder={placeholder} className="truncate"/>
      </SelectTrigger>
      <SelectContent className="max-w-[92vw] font-normal">
        {choices.map(item => <SelectItem key={item.value} value={item.value}>{item.label}</SelectItem>)}
      </SelectContent>
    </Select>
    {hint && <small id={labelId+'-hint'} className="font-normal text-muted-foreground">{hint}</small>}
  </div>
}
