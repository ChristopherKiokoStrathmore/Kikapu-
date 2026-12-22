import { copy } from '../copy/en-GB'
import { buzz } from '../lib/device'
import { Icon } from './Icon'

/** A large number pad for PINs, phone numbers and slip numbers, usable one-handed. */
export function NumberPad({
  value,
  onChange,
  maxLength = 13,
  label,
}: {
  value: string
  onChange: (next: string) => void
  maxLength?: number
  label: string
}) {
  const press = (key: string) => {
    if (key === 'back') onChange(value.slice(0, -1))
    else if (key === 'clear') onChange('')
    else if (value.length < maxLength) onChange(value + key)
    else buzz('refused')
  }
  const keys = ['1', '2', '3', '4', '5', '6', '7', '8', '9', 'clear', '0', 'back']
  return (
    <div className="numpad" role="group" aria-label={label}>
      {keys.map((key) => {
        const fn = key === 'back' || key === 'clear'
        return (
          <button
            key={key}
            type="button"
            className={fn ? 'fn' : undefined}
            onClick={() => press(key)}
            aria-label={key === 'back' ? copy.common.delete : key === 'clear' ? copy.common.clear : key}
          >
            {key === 'back' ? <Icon name="backspace" /> : key === 'clear' ? copy.common.clear : key}
          </button>
        )
      })}
    </div>
  )
}

export function PinDots({ length, filled }: { length: number; filled: number }) {
  return (
    <div className="pin-dots" aria-hidden="true">
      {Array.from({ length }, (_, i) => (
        <span key={i} className={i < filled ? 'on' : ''} />
      ))}
    </div>
  )
}
