import { useEffect, useState } from 'react'
import { Link } from 'react-router'
import { copy } from '../../copy/en-GB'
import { useMeta, useNow } from '../../data/hooks'
import type { EventInfo } from '../../data/types'
import { age, number } from '../../lib/format'
import { Icon } from '../../ui/Icon'
import { Card, EmptyState, Meter, PageHeader, SplitBar, Stat } from '../../ui/Layout'
import { Banner } from '../../ui/Status'
import { Loading, useGet } from './common'

interface Position {
  item_id: number
  name: string
  unit: string
  delivered: number
  expected_left: number
  left_now: number
  gap: number
  gap_since: string | null
  available_for_guests: number
}

interface BoardResponse {
  board: {
    packs_left: number
    people_in_pen: number
    gate: string
    margin: number
    stock_known: boolean
    serving_up_to: number | null
    positions: Position[]
    households: { registered: number; collected: number; green: number; orange: number; large: number }
    open_flags: number
    open_conflicts: number
    ink: { people_to_ink: number; fingers_per_vial: number; desks: number; vials: number }
  }
}

interface DeviceRow {
  id: string
  label: string
  staff: string | null
  role: string | null
  sync_age_seconds: number | null
  outbox_pending: number
  unhealthy: boolean
  revoked: boolean
  claimed: boolean
}

export function Board() {
  const query = useGet<BoardResponse>('/board', 5_000)
  const devices = useGet<{ devices: DeviceRow[] }>('/devices', 10_000)
  const event = useMeta<EventInfo | null>('event', null)
  const now = useNow(5_000)
  const board = query.data?.board
  const updated = query.dataUpdatedAt ? now - query.dataUpdatedAt : null
  return (
    <div>
      <PageHeader
        title={copy.admin.board}
        sub={
          <>
            {event ? `${event.name}. ${copy.settings.status[event.status] ?? event.status}. ` : ''}
            {updated !== null ? copy.common.updated(updated) : ''}
          </>
        }
      />
      <Loading query={query} height={180} count={2} />
      {board ? (
        <div className="stack loose">
          {board.open_conflicts > 0 ? (
            <div className="banner warn" role="alert">
              <span className="ico" aria-hidden="true">
                <Icon name="alert" />
              </span>
              <div className="grow">
                <p>{copy.admin.conflictsWaiting(board.open_conflicts)}</p>
                <p className="sub">{copy.admin.offlineConflict}</p>
              </div>
              <Link to="/admin/conflicts" className="btn small">
                {copy.admin.settleNow}
              </Link>
            </div>
          ) : null}
          <div className="board-grid">
            <div className="stack loose">
              <Households board={board} />
              <StockCard positions={board.positions} />
            </div>
            <div className="stack loose">
              <GateCard board={board} />
              <PhonesCard devices={devices.data?.devices ?? []} loading={devices.isLoading} />
              <InkCalculator initial={board.ink} />
            </div>
          </div>
        </div>
      ) : null}
    </div>
  )
}

function Households({ board }: { board: BoardResponse['board'] }) {
  const h = board.households
  return (
    <Card title={copy.admin.households}>
      <div className="hero-figure">
        {number(h.collected)}
        <span className="of">{copy.admin.collectedOf(h.registered)}</span>
      </div>
      <div className="mt">
        <SplitBar
          label={copy.admin.splitLabel}
          parts={[
            { status: 'red', label: copy.status.red, value: h.collected },
            { status: 'orange', label: copy.status.orange, value: h.orange },
            { status: 'green', label: copy.status.green, value: h.green },
          ]}
        />
      </div>
      <div className="stats mt">
        <Stat label={copy.admin.large} icon="handout" value={number(h.large)} />
        <Link to="/review" className="stat-link">
          <Stat
            label={copy.admin.openFlags}
            icon="shield"
            value={number(board.open_flags)}
            note={board.open_flags ? copy.admin.toReview : undefined}
          />
        </Link>
      </div>
    </Card>
  )
}

function GateCard({ board }: { board: BoardResponse['board'] }) {
  const warn = board.gate === 'warn'
  return (
    <Card title={copy.gate.title}>
      <div className="stats">
        <Stat
          label={copy.gate.packsLeft}
          icon="handout"
          value={board.stock_known ? number(board.packs_left) : '-'}
        />
        <Stat label={copy.gate.inPen} icon="users" value={number(board.people_in_pen)} />
      </div>
      {board.stock_known && board.packs_left > 0 ? (
        <div className="mt">
          <Meter
            value={board.people_in_pen}
            max={board.packs_left}
            warn={warn}
            label={copy.gate.meterLabel(board.people_in_pen, board.packs_left)}
          />
          <p className="muted small mt-s">{copy.gate.meterLabel(board.people_in_pen, board.packs_left)}</p>
        </div>
      ) : null}
      <div className="stack mt">
        {warn ? <Banner message={{ kind: 'warn', title: copy.gate.warn(board.margin) }} /> : null}
        {board.gate === 'closed' ? (
          <Banner
            message={{
              kind: 'info',
              title: copy.gate.closed,
              body: copy.gate.servingUpTo(board.serving_up_to),
            }}
          />
        ) : null}
        {!board.stock_known ? <Banner message={{ kind: 'neutral', title: copy.gate.stockUnknown }} /> : null}
      </div>
    </Card>
  )
}

function StockCard({ positions }: { positions: Position[] }) {
  return (
    <Card
      title={copy.admin.stock}
      actions={
        <Link to="/admin/stock" className="btn small quiet">
          {copy.admin.manageStock}
          <Icon name="chevron" />
        </Link>
      }
    >
      {positions.length === 0 ? (
        <p className="muted">{copy.settings.noStockYet}</p>
      ) : (
        <ul className="meters">
          {positions.map((row) => (
            <li key={row.item_id}>
              <div className="top">
                <span className="name">{row.name}</span>
                <span className="fig">
                  {number(row.left_now)}{' '}
                  <span className="muted">{copy.admin.ofDelivered(row.delivered)}</span>
                </span>
              </div>
              <Meter
                value={row.left_now}
                max={row.delivered}
                label={copy.admin.leftOf(row.name, row.left_now, row.delivered)}
              />
              <div className="below">
                <span>{copy.admin.expectedLeft(row.expected_left)}</span>
                <span>{copy.admin.forGuestsN(row.available_for_guests)}</span>
                {row.gap ? (
                  <span className="chip amber">
                    <Icon name="warning" />
                    {copy.admin.gapChip(row.gap, row.gap_since)}
                  </span>
                ) : null}
              </div>
            </li>
          ))}
        </ul>
      )}
    </Card>
  )
}

function PhonesCard({ devices, loading }: { devices: DeviceRow[]; loading: boolean }) {
  const live = devices.filter((d) => d.claimed && !d.revoked)
  const unhealthy = live.filter((d) => d.unhealthy).length
  return (
    <Card
      title={copy.admin.phones}
      hint={live.length ? copy.admin.phonesSummary(live.length, unhealthy) : undefined}
      actions={
        <Link to="/admin/phones" className="btn small quiet">
          {copy.admin.managePhones}
          <Icon name="chevron" />
        </Link>
      }
      flush
    >
      {loading ? null : live.length === 0 ? (
        <EmptyState icon="phone" title={copy.admin.noPhones} />
      ) : (
        <div className="list">
          {live.map((device) => (
            <div key={device.id} className="list-row compact">
              <span className="dot-ico neutral" aria-hidden="true">
                <Icon name="phone" />
              </span>
              <span className="main">
                <span className="title" style={{ fontSize: 17 }}>
                  {device.label}
                </span>
                <span className="meta">
                  {device.staff ?? '-'} ·{' '}
                  {device.sync_age_seconds === null
                    ? copy.admin.never
                    : copy.admin.syncedAgo(age(device.sync_age_seconds * 1000))}
                  {device.outbox_pending ? ` · ${copy.sync.waiting(device.outbox_pending)}` : ''}
                </span>
              </span>
              {device.unhealthy ? (
                <span className="chip amber">
                  <Icon name="warning" />
                  {copy.admin.phoneUnhealthy}
                </span>
              ) : (
                <span className="chip">
                  <Icon name="tick" />
                  {copy.admin.phoneHealthy}
                </span>
              )}
            </div>
          ))}
        </div>
      )}
    </Card>
  )
}

function InkCalculator({ initial }: { initial: BoardResponse['board']['ink'] }) {
  const [people, setPeople] = useState(String(initial.people_to_ink))
  const [fingers, setFingers] = useState(String(initial.fingers_per_vial))
  const [desks, setDesks] = useState(String(initial.desks))
  useEffect(() => setPeople(String(initial.people_to_ink)), [initial.people_to_ink])
  const p = Number(people) || 0
  const f = Math.max(1, Number(fingers) || 1)
  const d = Number(desks) || 0
  const vials = p <= 0 ? d : Math.ceil(p / f) * 2 + d
  return (
    <Card title={copy.admin.ink} hint={copy.admin.inkFormula}>
      <div className="row nowrap" style={{ alignItems: 'flex-end', gap: 16 }}>
        <div className="grow">
          <div className="eyebrow">{copy.admin.inkVials}</div>
          <div className="hero-figure" style={{ fontSize: 44 }}>
            {number(vials)}
          </div>
        </div>
        <span className="dot-ico neutral ico-lg" aria-hidden="true">
          <Icon name="ink" />
        </span>
      </div>
      <div className="ink-inputs">
        <label className="field">
          <span className="label small">{copy.admin.inkPeople}</span>
          <input
            className="num"
            inputMode="numeric"
            value={people}
            onChange={(e) => setPeople(e.target.value.replace(/\D/g, ''))}
          />
        </label>
        <label className="field">
          <span className="label small">{copy.admin.inkFingers}</span>
          <input
            className="num"
            inputMode="numeric"
            value={fingers}
            onChange={(e) => setFingers(e.target.value.replace(/\D/g, ''))}
          />
        </label>
        <label className="field">
          <span className="label small">{copy.admin.inkDesks}</span>
          <input
            className="num"
            inputMode="numeric"
            value={desks}
            onChange={(e) => setDesks(e.target.value.replace(/\D/g, ''))}
          />
        </label>
      </div>
    </Card>
  )
}
