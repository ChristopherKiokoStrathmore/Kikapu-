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
import { Field, Segmented, TextField } from '../ui/Field'
import { Icon } from '../ui/Icon'
import { ActionBar, Card, EmptyState, Meter, PageHeader, Stat } from '../ui/Layout'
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
  const [consent, setConsent] = useState<'yes' | 'no' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [banner, setBanner] = useState<BannerMessage | null>(null)
  const [busy, setBusy] = useState(false)
  const [closing, setClosing] = useState(false)
  useEffect(() => holdWakeLock(), [])

  const closed = board.gate === 'closed' || Boolean(event?.gate_closed_at)
  const warn = board.gate === 'warn' && !closed
  const servingUpTo = board.serving_up_to ?? event?.serving_up_to ?? null
  const figuresAge = board.at ? now - board.at : null
  const packs = board.packs_left ?? 0
  const inPen = board.people_in_pen ?? pen.length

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
          sms_consent: phoneGiven ? consent === 'yes' : null,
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
      window.scrollTo({ top: 0 })
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="stack loose">
      <PageHeader
        title={copy.gate.title}
        actions={
          closed ? (
            <span className="pill light">
              <Icon name="lock" />
              {copy.gate.closed}
            </span>
          ) : warn ? (
            <span className="pill offline">
              <Icon name="warning" />
              {copy.gate.slow}
            </span>
          ) : (
            <span className="pill light">
              <Icon name="gate" />
              {copy.gate.open}
            </span>
          )
        }
      />
      <Card>
        <div className="stats">
          <Stat
            label={copy.gate.packsLeft}
            icon="handout"
            value={board.stock_known === false ? '-' : number(board.packs_left)}
          />
          <Stat label={copy.gate.inPen} icon="users" value={number(board.people_in_pen)} />
        </div>
        {board.stock_known !== false && packs > 0 ? (
          <div style={{ marginTop: 14 }}>
            <Meter value={inPen} max={packs} warn={warn} label={copy.gate.meterLabel(inPen, packs)} />
            <p className="muted small" style={{ marginTop: 6 }}>
              {copy.gate.meterLabel(inPen, packs)}
            </p>
          </div>
        ) : null}
        {figuresAge !== null && figuresAge > 30_000 ? (
          <p className="muted small" style={{ marginTop: 6 }}>
            {copy.gate.figuresAge(figuresAge)}
          </p>
        ) : null}
      </Card>
      {board.stock_known === false ? (
        <Banner message={{ kind: 'neutral', title: copy.gate.stockUnknown }} />
      ) : null}
      {warn ? <Banner message={{ kind: 'warn', title: copy.gate.warn(board.margin ?? 0) }} /> : null}
      <Banner message={banner} />
      {closed ? (
        <div className="gate-state">
          <h2>{copy.gate.closed}</h2>
          <div className="value">{copy.gate.servingUpTo(servingUpTo)}</div>
        </div>
      ) : (
        <form
          onSubmit={(formEvent) => {
            formEvent.preventDefault()
            void register()
          }}
        >
          <Card title={copy.gate.registerTitle}>
            <div className="stack">
              <Field label={copy.gate.slip}>
                <input
                  className="huge num"
                  inputMode="numeric"
                  value={slip}
                  onChange={(changeEvent) => setSlip(changeEvent.target.value.replace(/\D/g, ''))}
                  autoComplete="off"
                />
              </Field>
              <TextField
                label={copy.gate.name}
                value={name}
                onChange={(changeEvent) => setName(changeEvent.target.value)}
                autoCapitalize="words"
                autoComplete="off"
              />
              <TextField
                label={copy.gate.area}
                value={area}
                onChange={(changeEvent) => setArea(changeEvent.target.value)}
                autoCapitalize="words"
                autoComplete="off"
              />
              <TextField
                label={copy.gate.phone}
                optional
                value={phone}
                onChange={(changeEvent) => {
                  setPhone(changeEvent.target.value)
                  if (!changeEvent.target.value.trim()) setConsent(null)
                }}
                inputMode="tel"
                autoComplete="off"
              />
              {phone.trim() ? (
                <div className="field">
                  <span className="label">{copy.gate.consent}</span>
                  <Segmented
                    label={copy.gate.consent}
                    value={consent ?? ('' as 'yes')}
                    onChange={setConsent}
                    options={[
                      { value: 'yes', label: copy.common.yes, icon: 'tick' },
                      { value: 'no', label: copy.common.no, icon: 'cross' },
                    ]}
                  />
                </div>
              ) : null}
              {error ? (
                <p className="error-text" role="alert">
                  <Icon name="warning" />
                  {error}
                </p>
              ) : null}
            </div>
          </Card>
          <ActionBar>
            <button type="submit" className="btn primary block" disabled={busy}>
              <Icon name="ticket" />
              {busy ? copy.common.saving : copy.gate.register}
            </button>
          </ActionBar>
        </form>
      )}
      <Card title={copy.gate.pen} actions={<span className="badge">{number(pen.length)}</span>} flush>
        {pen.length === 0 ? (
          <EmptyState icon="users" title={copy.gate.penEmpty} />
        ) : (
          <div className="list" style={{ border: 0, borderRadius: 0, boxShadow: 'none' }}>
            {pen.slice(0, 200).map((guest) => (
              <div key={guest.id} className="list-row">
                <span className="slip-badge">{guest.slip_number}</span>
                <span className="main">
                  <span className="title">{guest.name}</span>
                  {guest.area ? <span className="meta">{guest.area}</span> : null}
                </span>
                <button
                  type="button"
                  className="btn small"
                  aria-label={copy.gate.leftLabel(guest.slip_number)}
                  onClick={() => void act('guest.mark_left', { guest_id: guest.id })}
                >
                  <Icon name="logout" />
                  {copy.gate.left}
                </button>
              </div>
            ))}
          </div>
        )}
      </Card>
      {!closed ? (
        <button type="button" className="btn block" onClick={() => setClosing(true)}>
          <Icon name="lock" />
          {copy.gate.closeGate}
        </button>
      ) : null}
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
              <Icon name="lock" />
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
