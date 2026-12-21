import { useEffect, useState, type FormEvent } from 'react'
import { useNavigate } from 'react-router'
import { copy } from '../copy/en-GB'
import { ApiFailure } from '../data/api'
import { useStore } from '../data/hooks'
import { authStore, rememberedSignIn, signIn, signOut, unlock } from '../data/session'
import { engine } from '../data/sync'
import { APP_VERSION } from '../lib/config'
import { canInstall, isIos, isStandalone, onInstallChange, promptInstall } from '../lib/device'
import { TextField } from '../ui/Field'
import { BasketMark, Icon } from '../ui/Icon'
import { NumberPad, PinDots } from '../ui/NumberPad'
import { Banner, type BannerMessage } from '../ui/Status'

export function Login() {
  const navigate = useNavigate()
  const { reason } = useStore(authStore)
  const [deviceLabel, setDeviceLabel] = useState('')
  const [editLabel, setEditLabel] = useState(true)
  const [staffCode, setStaffCode] = useState('')
  const [pin, setPin] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<BannerMessage | null>(null)
  const [installable, setInstallable] = useState(canInstall())

  useEffect(() => onInstallChange(() => setInstallable(canInstall())), [])
  useEffect(() => {
    void rememberedSignIn().then((remembered) => {
      if (remembered.deviceLabel) {
        setDeviceLabel(remembered.deviceLabel)
        setEditLabel(false)
      }
      if (remembered.staffCode) setStaffCode(remembered.staffCode)
    })
  }, [])
  useEffect(() => {
    if (reason === 'expired') setMessage({ kind: 'warn', title: copy.login.expired })
    else if (reason === 'wiped') setMessage({ kind: 'warn', title: copy.login.wiped })
    else if (reason === 'signed_out') setMessage({ kind: 'neutral', title: copy.login.signedOut })
  }, [reason])

  const submit = async (event?: FormEvent) => {
    event?.preventDefault()
    if (busy || pin.length < 4 || !staffCode.trim() || !deviceLabel.trim()) return
    setBusy(true)
    setMessage(null)
    try {
      await signIn(staffCode, pin, deviceLabel)
      await engine.start()
      engine.refreshReference()
      navigate('/', { replace: true })
    } catch (error) {
      setPin('')
      if (error instanceof ApiFailure) {
        if (error.status === 0) setMessage({ kind: 'warn', title: copy.login.offline })
        else if (error.code === 'pin_locked' && typeof error.details.locked_until === 'string') {
          setMessage({ kind: 'warn', title: copy.login.locked(error.details.locked_until) })
        } else setMessage({ kind: 'warn', title: error.message })
      } else {
        setMessage({ kind: 'warn', title: copy.errors.generic })
      }
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="login-screen">
      <div className="login-brand">
        <BasketMark />
        <div>
          <h1>{copy.app.name}</h1>
          <div className="muted">{copy.app.tagline}</div>
        </div>
      </div>
      <form className="stack" onSubmit={submit}>
        <h2>{copy.login.title}</h2>
        <Banner message={message} />
        {editLabel ? (
          <TextField
            label={copy.login.deviceLabel}
            hint={copy.login.deviceLabelHint}
            value={deviceLabel}
            onChange={(event) => setDeviceLabel(event.target.value)}
            autoComplete="off"
            autoCapitalize="words"
            required
          />
        ) : (
          <div className="row">
            <div className="grow">
              <div className="muted small">{copy.login.deviceLabel}</div>
              <strong>{deviceLabel}</strong>
            </div>
            <button type="button" className="btn small quiet" onClick={() => setEditLabel(true)}>
              {copy.login.changeDevice}
            </button>
          </div>
        )}
        <TextField
          label={copy.login.staffCode}
          hint={copy.login.staffCodeHint}
          value={staffCode}
          onChange={(event) => setStaffCode(event.target.value.toUpperCase())}
          autoComplete="username"
          autoCapitalize="characters"
          spellCheck={false}
          required
        />
        <div>
          <div className="field">
            <span id="pin-label">{copy.login.pin}</span>
          </div>
          <PinDots length={Math.max(4, pin.length)} filled={pin.length} />
          <NumberPad value={pin} onChange={setPin} maxLength={8} label={copy.login.pin} />
        </div>
        <button type="submit" className="btn primary block" disabled={busy || pin.length < 4}>
          {busy ? copy.login.signingIn : copy.login.signIn}
        </button>
        {installable ? (
          <button type="button" className="btn block" onClick={() => void promptInstall()}>
            <Icon name="download" />
            {copy.login.install}
          </button>
        ) : isIos() && !isStandalone() ? (
          <Banner message={{ kind: 'neutral', title: copy.login.iosInstall }} />
        ) : null}
        <p className="muted small">{copy.login.version(APP_VERSION)}</p>
      </form>
    </div>
  )
}

export function LockScreen() {
  const { session } = useStore(authStore)
  const [pin, setPin] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<BannerMessage | null>(null)
  const submit = async () => {
    if (busy || pin.length < 4) return
    setBusy(true)
    const outcome = await unlock(pin)
    setBusy(false)
    setPin('')
    if (outcome.result === 'wrong') setMessage({ kind: 'warn', title: copy.lock.wrong(outcome.left) })
  }
  const notMe = async () => {
    await signOut()
  }
  return (
    <div className="lock-screen stack">
      <div className="login-brand">
        <BasketMark />
        <h1>{copy.lock.title}</h1>
      </div>
      <p>{copy.lock.hint(session?.staff.name ?? '')}</p>
      <Banner message={message} />
      <PinDots length={Math.max(4, pin.length)} filled={pin.length} />
      <NumberPad value={pin} onChange={setPin} maxLength={8} label={copy.login.pin} />
      <button
        type="button"
        className="btn primary block"
        onClick={() => void submit()}
        disabled={busy || pin.length < 4}
      >
        <Icon name="lock" />
        {copy.common.confirm}
      </button>
      <button type="button" className="btn quiet block" onClick={() => void notMe()}>
        {copy.lock.notYou}
      </button>
    </div>
  )
}
