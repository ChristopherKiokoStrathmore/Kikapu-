import { useState, type FormEvent } from 'react'
import { copy } from '../copy/en-GB'
import { ApiFailure } from '../data/api'
import { useStore } from '../data/hooks'
import { authStore, changePin, pinProblem, signOut } from '../data/session'
import { TextField } from '../ui/Field'
import { Icon } from '../ui/Icon'
import { Banner, type BannerMessage } from '../ui/Status'
import { Hero } from './Login'

function failure(error: unknown): BannerMessage {
  if (error instanceof ApiFailure && error.status === 0) return { kind: 'warn', title: copy.pin.offline }
  return { kind: 'warn', title: error instanceof Error ? error.message : String(error) }
}

/** The PIN fields and checks shared by first sign-in and "Change my PIN". */
export function PinForm({
  askCurrent,
  onDone,
  submitLabel,
}: {
  askCurrent: boolean
  onDone: () => void
  submitLabel: string
}) {
  const { session } = useStore(authStore)
  const [current, setCurrent] = useState('')
  const [pin, setPin] = useState('')
  const [again, setAgain] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<BannerMessage | null>(null)
  const phone = session?.staff.code ?? ''
  const submit = async (event: FormEvent) => {
    event.preventDefault()
    const problem = pinProblem(pin, phone) ?? (pin !== again ? copy.pin.mismatch : null)
    if (problem) {
      setMessage({ kind: 'warn', title: problem })
      return
    }
    setBusy(true)
    try {
      await changePin(askCurrent ? current : '', pin)
      onDone()
    } catch (error) {
      setMessage(failure(error))
    } finally {
      setBusy(false)
    }
  }
  const digits = {
    type: 'password',
    inputMode: 'numeric' as const,
    autoComplete: 'off',
    maxLength: 6,
    required: true,
  }
  return (
    <form className="stack" onSubmit={(event) => void submit(event)}>
      <Banner message={message} />
      {askCurrent ? (
        <TextField
          label={copy.pin.current}
          value={current}
          onChange={(event) => setCurrent(event.target.value.replace(/\D/g, ''))}
          {...digits}
        />
      ) : null}
      <TextField
        label={copy.pin.new}
        hint={copy.pin.rules}
        value={pin}
        onChange={(event) => setPin(event.target.value.replace(/\D/g, ''))}
        {...digits}
      />
      <TextField
        label={copy.pin.again}
        value={again}
        onChange={(event) => setAgain(event.target.value.replace(/\D/g, ''))}
        {...digits}
      />
      <button type="submit" className="btn primary block xl" disabled={busy || pin.length < 4}>
        <Icon name="key" />
        {busy ? copy.pin.saving : submitLabel}
      </button>
    </form>
  )
}

/** Shown after a correct default PIN, before any other screen (Part 4). */
export function ChoosePin() {
  const { session } = useStore(authStore)
  return (
    <div className="auth">
      <Hero />
      <div className="auth-main">
        <div className="auth-card stack loose">
          <h2>{copy.pin.chooseTitle}</h2>
          <p className="muted">{copy.pin.chooseHint(session?.staff.name ?? '')}</p>
          <PinForm askCurrent={false} onDone={() => undefined} submitLabel={copy.pin.save} />
          <button type="button" className="btn block quiet" onClick={() => void signOut()}>
            <Icon name="logout" />
            {copy.common.signOut}
          </button>
        </div>
      </div>
    </div>
  )
}
