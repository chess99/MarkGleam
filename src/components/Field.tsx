import {
  cloneElement,
  isValidElement,
  useId,
  useState,
  type ReactElement,
  type ReactNode,
} from 'react'

interface PixelFieldProps {
  label: string
  value: number
  onChange: (value: number) => void
  min: number
  max: number
  step?: number
}

// 只在输入完整尺寸时刷新预览，删掉旧数字或尚未输完时保留原尺寸。
export function PixelField({ label, value, onChange, min, max, step }: PixelFieldProps) {
  const [draft, setDraft] = useState<string>()
  return (
    <Field label={label} value={`${value}px`}>
      <input
        type="number"
        inputMode="numeric"
        min={min}
        max={max}
        step={step}
        value={draft ?? value}
        onChange={({ currentTarget }) => {
          const next = currentTarget.valueAsNumber
          if (Number.isInteger(next) && next >= min && next <= max) {
            setDraft(undefined)
            onChange(next)
          } else {
            setDraft(currentTarget.value)
          }
        }}
        onBlur={() => setDraft(undefined)}
        onKeyDown={(event) => {
          if (event.key === 'Enter') event.currentTarget.blur()
        }}
      />
    </Field>
  )
}

interface FieldProps {
  label: string
  value?: string | number
  children: ReactNode
}

export function Field({ label, value, children }: FieldProps) {
  const controlId = useId()
  const labelId = useId()
  const child = isValidElement(children)
    ? (children as ReactElement<{
        id?: string
        role?: string
        'aria-labelledby'?: string
      }>)
    : undefined
  const nativeControl =
    child &&
    typeof child.type === 'string' &&
    ['input', 'select', 'textarea'].includes(child.type)
  const control = child
    ? cloneElement(child, {
        ...(nativeControl ? { id: child.props.id ?? controlId } : {}),
        'aria-labelledby': child.props['aria-labelledby'] ?? labelId,
        ...(!nativeControl ? { role: child.props.role ?? 'group' } : {}),
      })
    : children

  return (
    <div className="field">
      <span className="field-label">
        {nativeControl ? (
          <label id={labelId} htmlFor={child?.props.id ?? controlId}>
            {label}
          </label>
        ) : (
          <span id={labelId}>{label}</span>
        )}
        {value !== undefined && (
          <span className="field-value" aria-hidden="true">
            {value}
          </span>
        )}
      </span>
      {control}
    </div>
  )
}
