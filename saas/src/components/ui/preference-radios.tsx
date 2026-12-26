// Public privacy controls must also submit from a browser with JavaScript disabled.
export function PreferenceRadios({label,name,defaultValue,choices,hint}: {
  label:string;name:string;defaultValue:string;choices:{label:string;value:string}[];hint?:string
}) {
  return <fieldset className="grid gap-2"><legend className="mb-1 text-sm font-semibold">{label}</legend>
    <div className="flex flex-wrap gap-x-4">{choices.map(x=><label key={x.value} className="flex items-center gap-2 py-1">
      <input type="radio" name={name} value={x.value} defaultChecked={x.value===defaultValue} className="accent-primary" />{x.label}
    </label>)}</div>{hint && <small className="text-muted-foreground">{hint}</small>}
  </fieldset>
}
