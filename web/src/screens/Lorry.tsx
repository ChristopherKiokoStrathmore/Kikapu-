import { useEffect, useMemo, useState } from 'react'
import { copy } from '../copy/en-GB'
import { act, actAndWait } from '../data/actions'
import { db } from '../data/db'
import { useLive, useMeta, useNow, useStore } from '../data/hooks'
import { authStore } from '../data/session'
import { copyAgeSeconds, syncStore } from '../data/sync'
import type { Deacon, EventInfo, OutboxItem, StockItem, StoredHousehold, SurnameRange } from '../data/types'
import { STALE_MS } from '../lib/config'
import { buzz, holdWakeLock } from '../lib/device'
import { uuid7 } from '../lib/uuid7'
import { Field, SearchInput, Segmented } from '../ui/Field'
import { HouseCard, HouseRow, HouseSummary, Recipe } from '../ui/HouseCard'
import { Icon } from '../ui/Icon'
import { ActionBar, EmptyState, PageHeader } from '../ui/Layout'
import { Sheet } from '../ui/Sheet'
import { Banner, StatusBand, type BannerMessage } from '../ui/Status'
import { useSearch } from '../ui/useSearch'

const SEARCH_LIMIT = 30

function inRange(initial: string, range: SurnameRange | undefined): boolean {
  if (!range || !initial) return true
  const letter = initial.toUpperCase()
  return range.from.toUpperCase() <= letter && letter <= range.to.toUpperCase()
}

function outcome(settled: OutboxItem | null, success: BannerMessage): BannerMessage {
  if (!settled) return { kind: 'warn', title: copy.lorry.savedOffline }
  if (settled.status === 'done') return success
  if (settled.status === 'conflict') {
    return { kind: 'red', title: copy.lorry.refusedCollected(settled.error?.message ?? '') }
  }
  if (settled.error?.code === 'needs_deacon') return { kind: 'orange', title: settled.error.message }
  return { kind: 'warn', title: settled.error?.message ?? copy.errors.generic }
}

export function LorryScreen() {
  const [mode, setMode] = useState<'members' | 'guests'>('members')
  const [banner, setBanner] = useState<BannerMessage | null>(null)
  const [counting, setCounting] = useState(false)
  const stock = useMeta<StockItem[]>('stock', [])
  useEffect(() => holdWakeLock(), [])
  return (
    <div className="stack loose">
      <PageHeader
        title={copy.lorry.title}
        actions={
          <button type="button" className="btn small" onClick={() => setCounting(true)}>
            <Icon name="boxes" />
            {copy.lorry.count}
          </button>
        }
      />
      <Segmented
        label={copy.lorry.title}
        value={mode}
        onChange={(next) => {
          setMode(next)
          setBanner(null)
        }}
        options={[
          { value: 'members', label: copy.lorry.members, icon: 'users' },
          { value: 'guests', label: copy.lorry.guests, icon: 'ticket' },
        ]}
      />
      <Banner message={banner} />
      {mode === 'members' ? (
        <Members stock={stock} setBanner={setBanner} />
      ) : (
        <Guests stock={stock} setBanner={setBanner} />
      )}
      {counting ? <CountSheet stock={stock} onClose={() => setCounting(false)} onSaved={setBanner} /> : null}
    </div>
  )
}

function Members({ stock, setBanner }: { stock: StockItem[]; setBanner: (m: BannerMessage | null) => void }) {
  const { session } = useStore(authStore)
  const event = useMeta<EventInfo | null>('event', null)
  const deacons = useMeta<Deacon[]>('deacons', [])
  const { fullSyncAt } = useStore(syncStore)
  const now = useNow(10_000)
  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [confirmRange, setConfirmRange] = useState(false)
  const [vouching, setVouching] = useState(false)
  const results = useSearch(query, session?.keySecret ?? null, SEARCH_LIMIT)
  const house = useLive(() => (selected ? db.households.get(selected) : undefined), [selected], undefined)
  const range = event?.settings.surname_split?.find((r) => r.device_label === session?.device.label)
  const sorted = useMemo(
    () =>
      results
        .filter((r) => r.house && !r.house.merged_into)
        .sort(
          (a, b) =>
            Number(inRange(b.house!.surname_initial, range)) -
            Number(inRange(a.house!.surname_initial, range)),
        ),
    [results, range],
  )
  const copyAge = fullSyncAt ? now - fullSyncAt : null
  const stale = copyAge === null || copyAge > STALE_MS

  const handOver = async (vouchedBy?: { id: string; reason: string }) => {
    if (!house || busy) return
    setBusy(true)
    setConfirmRange(false)
    setVouching(false)
    const name = house.display_name
    try {
      const { settled } = await actAndWait('handout.create', {
        household_id: house.id,
        copy_age_seconds: copyAgeSeconds(),
        ...(vouchedBy ? { vouched_by: vouchedBy.id, reason: vouchedBy.reason } : {}),
      })
      const message = outcome(settled, { kind: 'done', title: copy.lorry.handedOver(name) })
      setBanner(message)
      buzz(settled && settled.status !== 'done' ? 'refused' : 'ok')
      if (!settled || settled.status === 'done') setQuery('')
      window.scrollTo({ top: 0 })
    } finally {
      setBusy(false)
    }
  }

  const start = () => {
    if (!house) return
    if (!inRange(house.surname_initial, range)) setConfirmRange(true)
    else void handOver()
  }

  const next = () => {
    setSelected(null)
    setQuery('')
    setBanner(null)
    window.scrollTo({ top: 0 })
  }

  const searching = query.trim().length >= 2

  return (
    <>
      {range ? (
        <div className="chips">
          <span className="chip">
            <Icon name="users" />
            {copy.lorry.yourRange(range.from, range.to)}
          </span>
        </div>
      ) : null}
      <SearchInput
        label={copy.lorry.search}
        value={query}
        onChange={(value) => {
          setQuery(value)
          setSelected(null)
          setBanner(null)
        }}
      />
      {house ? (
        <HouseCard house={house} stock={stock} showRecipe />
      ) : searching ? (
        sorted.length === 0 ? (
          <EmptyState icon="search" title={copy.desk.noMatch} body={copy.lorry.noMatchHint} />
        ) : (
          <div className="list">
            {sorted.map(({ hit, house: row }) => (
              <HouseRow key={hit.id} house={row!} onSelect={() => setSelected(row!.id)} />
            ))}
            {results.length >= SEARCH_LIMIT ? (
              <div className="list-note">{copy.common.moreMatches(SEARCH_LIMIT)}</div>
            ) : null}
          </div>
        )
      ) : (
        <EmptyState icon="handout" title={copy.lorry.startTitle} body={copy.lorry.startBody} />
      )}
      {house && !house.merged_into && house.status !== 'red' ? (
        <ActionBar>
          {house.status === 'orange' || house.blocked ? (
            <>
              <p className="bar-note">{copy.lorry.needsDeacon}</p>
              <button
                type="button"
                className="btn deacon block"
                onClick={() => setVouching(true)}
                disabled={busy}
              >
                <Icon name="shield" />
                {copy.lorry.vouch}
              </button>
            </>
          ) : (
            <button
              type="button"
              className={`btn block ${stale ? 'stale' : 'ready'}`}
              onClick={start}
              disabled={busy}
            >
              <Icon name={stale ? 'clock' : 'tick'} />
              {busy
                ? copy.lorry.handingOver
                : stale
                  ? copy.lorry.handOverStale(copyAge ?? STALE_MS)
                  : copy.lorry.handOver}
            </button>
          )}
          <button type="button" className="btn quiet block small" onClick={() => setSelected(null)}>
            <Icon name="back" />
            {copy.common.back}
          </button>
        </ActionBar>
      ) : house ? (
        <ActionBar>
          <button type="button" className="btn primary block" onClick={next}>
            <Icon name="search" />
            {copy.lorry.next}
          </button>
        </ActionBar>
      ) : null}
      {confirmRange && house && range ? (
        <Sheet title={copy.lorry.outsideRange(range.from, range.to)} onClose={() => setConfirmRange(false)}>
          <HouseSummary house={house} />
          <div className="actions">
            <button type="button" className="btn ready block" onClick={() => void handOver()}>
              <Icon name="tick" />
              {copy.lorry.outsideConfirm}
            </button>
            <button type="button" className="btn quiet block" onClick={() => setConfirmRange(false)}>
              {copy.common.cancel}
            </button>
          </div>
        </Sheet>
      ) : null}
      {vouching && house ? (
        <VouchSheet
          house={house}
          deacons={deacons}
          onClose={() => setVouching(false)}
          onVouch={(id, reason) => void handOver({ id, reason })}
        />
      ) : null}
    </>
  )
}

function VouchSheet({
  house,
  deacons,
  onClose,
  onVouch,
}: {
  house: StoredHousehold
  deacons: Deacon[]
  onClose: () => void
  onVouch: (deaconId: string, reason: string) => void
}) {
  const [deacon, setDeacon] = useState(deacons[0]?.id ?? '')
  const [reason, setReason] = useState('')
  return (
    <Sheet title={copy.lorry.vouchTitle} onClose={onClose}>
      <div className="stack">
        <HouseSummary house={house} />
        {deacons.length === 0 ? (
          <Banner message={{ kind: 'warn', title: copy.lorry.noDeacons }} />
        ) : (
          <Field label={copy.lorry.chooseDeacon}>
            <select value={deacon} onChange={(event) => setDeacon(event.target.value)}>
              {deacons.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name} ({d.code})
                </option>
              ))}
            </select>
          </Field>
        )}
        <Field label={copy.common.reason} hint={copy.common.reasonHint}>
          <input value={reason} onChange={(event) => setReason(event.target.value)} maxLength={200} />
        </Field>
      </div>
      <div className="actions">
        <button
          type="button"
          className="btn ready block"
          disabled={!deacon || !reason.trim()}
          onClick={() => onVouch(deacon, reason.trim())}
        >
          <Icon name="tick" />
          {copy.lorry.handOver}
        </button>
        <button type="button" className="btn quiet block" onClick={onClose}>
          {copy.common.cancel}
        </button>
      </div>
    </Sheet>
  )
}

function Guests({ stock, setBanner }: { stock: StockItem[]; setBanner: (m: BannerMessage | null) => void }) {
  const [slip, setSlip] = useState('')
  const [busy, setBusy] = useState(false)
  const number = Number.parseInt(slip, 10)
  const valid = Number.isFinite(number) && number > 0
  const guest = useLive(
    () => (valid ? db.guests.where('slip_number').equals(number).first() : undefined),
    [valid, number],
    undefined,
  )
  const served = Boolean(guest?.served_at)
  const give = async () => {
    if (!valid || busy) return
    setBusy(true)
    try {
      const { settled } = await actAndWait('handout.create', {
        slip_number: number,
        ...(guest ? { guest_id: guest.id } : {}),
        copy_age_seconds: copyAgeSeconds(),
      })
      setBanner(outcome(settled, { kind: 'done', title: copy.lorry.packGiven(number) }))
      buzz(settled && settled.status !== 'done' ? 'refused' : 'ok')
      if (!settled || settled.status === 'done') setSlip('')
    } finally {
      setBusy(false)
    }
  }
  return (
    <>
      <SearchInput
        label={copy.lorry.guestSearch}
        value={slip}
        inputMode="numeric"
        onChange={(value) => {
          setSlip(value.replace(/\D/g, ''))
          setBanner(null)
        }}
      />
      {valid ? (
        <article className="house">
          <StatusBand status={served ? 'red' : 'purple'} />
          <div className="house-body">
            <div>
              <div className="house-name">{guest?.name ? guest.name : `${copy.gate.slip} ${number}`}</div>
              <div className="chips" style={{ marginTop: 10 }}>
                <span className="chip">
                  <Icon name="ticket" />
                  {copy.lorry.slipChip(number)}
                </span>
                {guest?.area ? (
                  <span className="chip">
                    <Icon name="gate" />
                    {guest.area}
                  </span>
                ) : null}
              </div>
            </div>
            {!guest ? <div className="callout warn">{copy.lorry.guestUnknown(number)}</div> : null}
            {served ? <div className="callout red">{copy.lorry.guestServed(number)}</div> : null}
            {guest?.left_at ? <p className="muted">{copy.lorry.guestLeft(number)}</p> : null}
            {!served ? (
              <div>
                <div className="eyebrow" style={{ marginBottom: 8 }}>
                  {copy.lorry.recipe}
                </div>
                <Recipe items={stock} size="guest" />
              </div>
            ) : null}
          </div>
        </article>
      ) : (
        <EmptyState icon="ticket" title={copy.lorry.guestStartTitle} body={copy.lorry.guestStartBody} />
      )}
      {valid && !served ? (
        <ActionBar>
          <button type="button" className="btn ready block" onClick={() => void give()} disabled={busy}>
            <Icon name="tick" />
            {busy ? copy.lorry.handingOver : copy.lorry.tickPack}
          </button>
        </ActionBar>
      ) : null}
    </>
  )
}

function CountSheet({
  stock,
  onClose,
  onSaved,
}: {
  stock: StockItem[]
  onClose: () => void
  onSaved: (m: BannerMessage) => void
}) {
  const [counts, setCounts] = useState<Record<number, string>>({})
  const filled = stock.filter((item) => /^\d+$/.test(counts[item.id] ?? '')).length
  const complete = stock.length > 0 && filled === stock.length
  const save = async () => {
    await act('stock.count', {
      id: uuid7(),
      kind: 'hourly',
      counts: stock.map((item) => ({ item_id: item.id, quantity: Number(counts[item.id]) })),
    })
    buzz('ok')
    onSaved({ kind: 'neutral', title: copy.lorry.countSaved })
    onClose()
  }
  return (
    <Sheet title={copy.lorry.countTitle} onClose={onClose}>
      <p className="muted">{copy.lorry.countHint}</p>
      {stock.length === 0 ? <Banner message={{ kind: 'warn', title: copy.lorry.noStock }} /> : null}
      <div className="stack" style={{ marginTop: 14 }}>
        {stock.map((item) => (
          <Field key={item.id} label={`${item.name} (${item.unit})`}>
            <input
              className="huge num"
              inputMode="numeric"
              value={counts[item.id] ?? ''}
              onChange={(event) => setCounts({ ...counts, [item.id]: event.target.value.replace(/\D/g, '') })}
            />
          </Field>
        ))}
      </div>
      <div className="actions">
        <button type="button" className="btn primary block" disabled={!complete} onClick={() => void save()}>
          <Icon name="tick" />
          {copy.lorry.saveCount(filled, stock.length)}
        </button>
        <button type="button" className="btn quiet block" onClick={onClose}>
          {copy.common.cancel}
        </button>
      </div>
    </Sheet>
  )
}
