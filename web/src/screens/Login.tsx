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
import { BasketMark, Icon, Weave } from '../ui/Icon'
import { initialsOf } from '../ui/Layout'
import { NumberPad, PinDots } from '../ui/NumberPad'
import { Banner, type BannerMessage } from '../ui/Status'
import { UpdateOffer } from '../ui/Shell'

export function Hero() {
  return (
    <div className="auth-hero">
      <Weave className="weave" />
      <div className="mark">
        <BasketMark />
      </div>
      <h1>{copy.app.name}</h1>
      <p>{copy.app.tagline}</p>
      <p className="small" style={{ marginTop: 14, maxWidth: 420 }}>
        {copy.login.heroLine}
      </p>
    </div>
  )
}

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
    <div className="auth">
      <Hero />
      <div className="auth-main">
        <form className="auth-card stack loose" onSubmit={submit}>
          <h2>{copy.login.title}</h2>
          <UpdateOffer />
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
            <div className="device-line">
              <Icon name="phone" />
              <div className="grow">
                <div className="muted small">{copy.login.deviceLabel}</div>
                <strong>{deviceLabel}</strong>
              </div>
              <button
                type="button"
                className="btn small quiet"
                aria-label={copy.login.changeDevice}
                onClick={() => setEditLabel(true)}
              >
                {copy.common.change}
              </button>
            </div>
          )}
          <TextField
            label={copy.login.staffCode}
            hint={copy.login.staffCodeHint}
            value={staffCode}
            onChange={(event) => setStaffCode(event.target.value)}
            type="tel"
            inputMode="tel"
            autoComplete="tel"
            spellCheck={false}
            required
          />
          <div>
            <div className="field">
              <span className="label" id="pin-label">
                {copy.login.pin}
              </span>
            </div>
            <PinDots length={Math.max(4, pin.length)} filled={pin.length} />
            <NumberPad value={pin} onChange={setPin} maxLength={8} label={copy.login.pin} />
          </div>
          <button type="submit" className="btn primary block xl" disabled={busy || pin.length < 4}>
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
        </form>
        <p className="auth-foot">{copy.login.version(APP_VERSION)}</p>
      </div>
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
  const name = session?.staff.name ?? ''
  return (
    <div className="auth">
      <Hero />
      <div className="auth-main">
        <div className="auth-card stack loose">
          <div className="lock-face">
            <span className="avatar" aria-hidden="true">
              {initialsOf(name)}
            </span>
            <h2>{copy.lock.title}</h2>
            <p className="muted">{copy.lock.hint(name)}</p>
          </div>
          <Banner message={message} />
          <div>
            <PinDots length={Math.max(4, pin.length)} filled={pin.length} />
            <NumberPad value={pin} onChange={setPin} maxLength={8} label={copy.login.pin} />
          </div>
          <button
            type="button"
            className="btn primary block xl"
            onClick={() => void submit()}
            disabled={busy || pin.length < 4}
          >
            <Icon name="unlock" />
            {copy.lock.unlock}
          </button>
          <button type="button" className="btn quiet block" onClick={() => void signOut()}>
            {copy.lock.notYou}
          </button>
        </div>
      </div>
    </div>
  )
}
