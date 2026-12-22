import { useId, type InputHTMLAttributes, type ReactNode } from 'react'
import { copy } from '../copy/en-GB'
import { Icon, type IconName } from './Icon'

export function Field({
  label,
  hint,
  optional = false,
  children,
}: {
  label: string
  hint?: string | undefined
  optional?: boolean
  children: ReactNode
}) {
  return (
    <label className="field">
      <span className="label">
        {label}
        {optional ? <span className="opt"> ({copy.common.optional})</span> : null}
      </span>
      {children}
      {hint ? <small>{hint}</small> : null}
    </label>
  )
}

export function TextField({
  label,
  hint,
  optional = false,
  ...input
}: { label: string; hint?: string | undefined; optional?: boolean } & InputHTMLAttributes<HTMLInputElement>) {
  return (
    <Field label={label} hint={hint} optional={optional}>
      <input {...input} />
    </Field>
  )
}

/** The big search box: a magnifier, large type, and a clear button once something is typed. */
export function SearchInput({
  label,
  hint,
  value,
  onChange,
  inputMode = 'text',
  autoFocus = false,
  hideLabel = false,
}: {
  label: string
  hint?: string | undefined
  value: string
  onChange: (next: string) => void
  inputMode?: InputHTMLAttributes<HTMLInputElement>['inputMode']
  autoFocus?: boolean
  hideLabel?: boolean
}) {
  const id = useId()
  return (
    <div className="field">
      <label htmlFor={id} className={hideLabel ? 'visually-hidden' : 'label'}>
        {label}
      </label>
      <div className="search">
        <span className="lead" aria-hidden="true">
          <Icon name="search" />
        </span>
        <input
          id={id}
          type="search"
          enterKeyHint="search"
          value={value}
          onChange={(event) => onChange(event.target.value)}
          inputMode={inputMode}
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize={inputMode === 'text' ? 'words' : 'off'}
          spellCheck={false}
          autoFocus={autoFocus}
        />
        {value ? (
          <button type="button" className="clear" aria-label={copy.common.clear} onClick={() => onChange('')}>
            <Icon name="clearInput" />
          </button>
        ) : null}
      </div>
      {hint ? <small>{hint}</small> : null}
    </div>
  )
}

export function Segmented<T extends string>({
  value,
  options,
  onChange,
  label,
}: {
  value: T
  options: Array<{ value: T; label: string; icon?: IconName }>
  onChange: (next: T) => void
  label: string
}) {
  return (
    <div className="segmented" role="group" aria-label={label}>
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          aria-pressed={option.value === value}
          onClick={() => onChange(option.value)}
        >
          {option.icon ? <Icon name={option.icon} /> : null}
          {option.label}
        </button>
      ))}
    </div>
  )
}

/** An on/off setting: a large switch with the words beside it. */
export function Toggle({
  label,
  hint,
  checked,
  onChange,
}: {
  label: string
  hint?: string | undefined
  checked: boolean
  onChange: (next: boolean) => void
}) {
  return (
    <label className="switch-row">
      <span className="text">
        <span className="strong">{label}</span>
        {hint ? <small>{hint}</small> : null}
      </span>
      <input
        type="checkbox"
        role="switch"
        className="switch"
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
      />
    </label>
  )
}

/** A number with large minus and plus buttons, so a thumb can change it without the keyboard. */
export function Stepper({
  label,
  value,
  onChange,
  min = 0,
  max = 999,
  step = 1,
}: {
  label: string
  value: string
  onChange: (next: string) => void
  min?: number
  max?: number
  step?: number
}) {
  const decimals = step < 1 ? (String(step).split('.')[1]?.length ?? 1) : 0
  const current = Number(value)
  const known = value.trim() !== '' && Number.isFinite(current)
  const set = (next: number) => {
    const bounded = Math.min(max, Math.max(min, next))
    onChange(bounded.toFixed(decimals).replace(/\.0+$/, ''))
  }
  return (
    <div className="stepper" role="group" aria-label={label}>
      <button
        type="button"
        aria-label={copy.common.less(label)}
        onClick={() => set((known ? current : min) - step)}
        disabled={known && current <= min}
      >
        <Icon name="minus" />
      </button>
      <input
        aria-label={label}
        inputMode={decimals ? 'decimal' : 'numeric'}
        value={value}
        onChange={(event) => onChange(event.target.value.replace(decimals ? /[^\d.]/g : /\D/g, ''))}
      />
      <button
        type="button"
        aria-label={copy.common.more(label)}
        onClick={() => set((known ? current : min) + step)}
        disabled={known && current >= max}
      >
        <Icon name="plus" />
      </button>
    </div>
  )
}

/** One line of a settings card: what it is and why on the left, the control on the right. */
export function Setting({
  title,
  hint,
  children,
  wide = false,
}: {
  title: string
  hint?: string | undefined
  children: ReactNode
  wide?: boolean
}) {
  return (
    <div className={`setting${wide ? ' wide-control' : ''}`}>
      <div className="text">
        <span className="title">{title}</span>
        {hint ? <small>{hint}</small> : null}
      </div>
      <div>{children}</div>
    </div>
  )
}
