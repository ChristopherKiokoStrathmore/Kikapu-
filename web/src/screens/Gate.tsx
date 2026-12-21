import { useEffect, useState } from 'react'
import { copy } from '../copy/en-GB'
import { act, actAndWait } from '../data/actions'
import { db } from '../data/db'
import { useLive, useMeta, useNow } from '../data/hooks'
import type { Board, EventInfo, StoredGuest } from '../data/types'
import { buzz, holdWakeLock } from '../lib/device'
import { number } from '../lib/format'
import { tryNormalisePhone } from '../lib/normalise'
import { uuid7 } from '../lib/uuid7'
import { Field, TextField } from '../ui/Field'
import { Sheet } from '../ui/Sheet'
import { Banner, type BannerMessage } from '../ui/Status'

type StampedBoard = Board & { at?: number }

export function GateScreen() {
  const board = useMeta<StampedBoard>('board', {})
  const event = useMeta<EventInfo | null>('event', null)
  const now = useNow(5_000)
  const pen = useLive(
    () =>
      db.guests
        .filter((g) => !g.served_at && !g.left_at)
        .toArray()
        .then((rows) => rows.sort((a, b) => a.slip_number - b.slip_number)),
    [],
    [] as StoredGuest[],
  )
  const [slip, setSlip] = useState('')
  const [name, setName] = useState('')
  const [area, setArea] = useState('')
  const [phone, setPhone] = useState('')
  const [consent, setConsent] = useState<boolean | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [banner, setBanner] = useState<BannerMessage | null>(null)
  const [busy, setBusy] = useState(false)
  const [closing, setClosing] = useState(false)
  useEffect(() => holdWakeLock(), [])

  const closed = board.gate === 'closed' || Boolean(event?.gate_closed_at)
  const servingUpTo = board.serving_up_to ?? event?.serving_up_to ?? null
  const figuresAge = board.at ? now - board.at : null

  const register = async () => {
    setError(null)
    const slipNumber = Number.parseInt(slip, 10)
    if (!Number.isFinite(slipNumber) || slipNumber <= 0) return setError(copy.gate.needSlip)
    if (!name.trim()) return setError(copy.gate.needName)
    const phoneGiven = phone.trim().length > 0
    if (phoneGiven && !tryNormalisePhone(phone)) return setError(copy.desk.needPhone)
    if (phoneGiven && consent === null) return setError(copy.gate.consentNeeded)
    setBusy(true)
    try {
      const { settled } = await actAndWait(
        'guest.create',
        {
          id: uuid7(),
          slip_number: slipNumber,
          name: name.trim(),
          area: area.trim(),
          phone: phoneGiven ? tryNormalisePhone(phone) : '',
          sms_consent: phoneGiven ? consent : null,
        },
        2_000,
      )
      if (settled && settled.status !== 'done') {
        buzz('refused')
        setBanner({ kind: 'warn', title: settled.error?.message ?? copy.errors.generic })
        return
      }
      buzz('ok')
      setBanner(
        settled?.result?.gate_closed
          ? {
              kind: 'info',
              title: copy.gate.closedNow,
              body: copy.gate.servingUpTo(settled.result.serving_up_to as number),
            }
          : {
              kind: 'done',
              title: copy.gate.registered(slipNumber),
              body: settled ? undefined : copy.desk.savedOffline,
            },
      )
      setSlip('')
      setName('')
      setArea('')
      setPhone('')
      setConsent(null)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="stack">
      <h1>{copy.gate.title}</h1>
      <div className="grid2">
        <div className="tile">
          <div className="label">{copy.gate.packsLeft}</div>
          <div className="value">{board.stock_known === false ? '-' : number(board.packs_left)}</div>
        </div>
        <div className="tile">
          <div className="label">{copy.gate.inPen}</div>
          <div className="value">{number(board.people_in_pen)}</div>
        </div>
      </div>
      {figuresAge !== null && figuresAge > 30_000 ? (
        <p className="muted small">{copy.gate.figuresAge(figuresAge)}</p>
      ) : null}
      {board.stock_known === false ? (
        <Banner message={{ kind: 'neutral', title: copy.gate.stockUnknown }} />
      ) : null}
      {board.gate === 'warn' && !closed ? (
        <Banner message={{ kind: 'warn', title: copy.gate.warn(board.margin ?? 0) }} />
      ) : null}
      <Banner message={banner} />
      {closed ? (
        <div className="gate-closed">
          <h2>{copy.gate.closed}</h2>
          <div className="value">{copy.gate.servingUpTo(servingUpTo)}</div>
        </div>
      ) : (
        <form
          className="stack"
          onSubmit={(event) => {
            event.preventDefault()
            void register()
          }}
        >
          <Field label={copy.gate.slip}>
            <input
              className="huge"
              inputMode="numeric"
              value={slip}
              onChange={(event) => setSlip(event.target.value.replace(/\D/g, ''))}
              autoComplete="off"
            />
          </Field>
          <TextField
            label={copy.gate.name}
            value={name}
            onChange={(event) => setName(event.target.value)}
            autoCapitalize="words"
            autoComplete="off"
          />
          <TextField
            label={copy.gate.area}
            value={area}
            onChange={(event) => setArea(event.target.value)}
            autoCapitalize="words"
            autoComplete="off"
          />
          <TextField
            label={`${copy.gate.phone} (${copy.common.optional})`}
            value={phone}
            onChange={(event) => {
              setPhone(event.target.value)
              if (!event.target.value.trim()) setConsent(null)
            }}
            inputMode="tel"
            autoComplete="off"
          />
          {phone.trim() ? (
            <div className="stack">
              <p>
                <strong>{copy.gate.consent}</strong>
              </p>
              <div className="segmented" role="group" aria-label={copy.gate.consent}>
                <button type="button" aria-pressed={consent === true} onClick={() => setConsent(true)}>
                  {copy.common.yes}
                </button>
                <button type="button" aria-pressed={consent === false} onClick={() => setConsent(false)}>
                  {copy.common.no}
                </button>
              </div>
            </div>
          ) : null}
          {error ? <p className="error-text">{error}</p> : null}
          <div className="action-bar">
            <div className="inner">
              <button type="submit" className="btn primary block" disabled={busy}>
                {busy ? copy.common.saving : copy.gate.register}
              </button>
            </div>
          </div>
        </form>
      )}
      <section className="section stack">
        <h2>
          {copy.gate.pen} ({number(pen.length)})
        </h2>
        {pen.length === 0 ? <p className="muted">{copy.gate.penEmpty}</p> : null}
        {pen.slice(0, 200).map((guest) => (
          <div key={guest.id} className="card row">
            <div className="grow">
              <strong>{guest.slip_number}</strong> {guest.name}
              {guest.area ? <span className="muted">, {guest.area}</span> : null}
            </div>
            <button
              type="button"
              className="btn small quiet"
              onClick={() => void act('guest.mark_left', { guest_id: guest.id })}
            >
              {copy.gate.left}
            </button>
          </div>
        ))}
        {!closed ? (
          <button type="button" className="btn block" onClick={() => setClosing(true)}>
            {copy.gate.closeGate}
          </button>
        ) : null}
      </section>
      {closing ? (
        <Sheet title={copy.gate.closeGate} onClose={() => setClosing(false)}>
          <p>{copy.gate.closeConfirm}</p>
          <div className="actions">
            <button
              type="button"
              className="btn primary block"
              onClick={() => {
                void act('gate.close', {})
                setClosing(false)
                setBanner({ kind: 'info', title: copy.gate.closedNow })
              }}
            >
              {copy.gate.closeGate}
            </button>
            <button type="button" className="btn quiet block" onClick={() => setClosing(false)}>
              {copy.common.cancel}
            </button>
          </div>
        </Sheet>
      ) : null}
    </div>
  )
}
