import { useEffect, useState } from 'react'
import { Link } from 'react-router'
import { copy } from '../../copy/en-GB'
import { age, number } from '../../lib/format'
import { Icon } from '../../ui/Icon'
import { Banner } from '../../ui/Status'
import { Loading, Tile, useGet } from './common'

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
  const board = query.data?.board
  return (
    <div className="stack">
      <h1>{copy.admin.board}</h1>
      <Loading query={query} />
      {board ? (
        <div className="grid-board">
          <div className="stack">
            <h2>{copy.admin.households}</h2>
            <div className="grid3">
              <Tile label={copy.admin.registered} value={number(board.households.registered)} />
              <Tile label={copy.admin.collected} value={number(board.households.collected)} />
              <Tile label={copy.admin.ready} value={number(board.households.green)} />
              <Tile label={copy.admin.orange} value={number(board.households.orange)} />
              <Tile label={copy.admin.large} value={number(board.households.large)} />
              <Tile label={copy.admin.openFlags} value={number(board.open_flags)} />
            </div>
            {board.open_conflicts > 0 ? (
              <Link to="/admin/conflicts" className="btn block">
                <Icon name="warning" />
                {copy.admin.openConflicts}: {number(board.open_conflicts)}
              </Link>
            ) : null}
            <h2>{copy.gate.title}</h2>
            <p className="big-number">{copy.admin.packsVsPen(board.packs_left, board.people_in_pen)}</p>
            {board.gate === 'warn' ? (
              <Banner message={{ kind: 'warn', title: copy.gate.warn(board.margin) }} />
            ) : null}
            {board.gate === 'closed' ? (
              <Banner
                message={{
                  kind: 'info',
                  title: copy.gate.closed,
                  body: copy.gate.servingUpTo(board.serving_up_to),
                }}
              />
            ) : null}
            {!board.stock_known ? (
              <Banner message={{ kind: 'neutral', title: copy.gate.stockUnknown }} />
            ) : null}
          </div>
          <div className="stack">
            <h2>{copy.admin.stock}</h2>
            <div className="table-wrap">
              <table className="data">
                <thead>
                  <tr>
                    <th>{copy.admin.item}</th>
                    <th className="num">{copy.admin.delivered}</th>
                    <th className="num">{copy.admin.expected}</th>
                    <th className="num">{copy.admin.left}</th>
                    <th className="num">{copy.admin.gap}</th>
                    <th className="num">{copy.admin.forGuests}</th>
                  </tr>
                </thead>
                <tbody>
                  {board.positions.map((row) => (
                    <tr key={row.item_id}>
                      <td>{row.name}</td>
                      <td className="num">{number(row.delivered)}</td>
                      <td className="num">{number(row.expected_left)}</td>
                      <td className="num">{number(row.left_now)}</td>
                      <td className="num">
                        {row.gap ? (
                          <strong>
                            {number(row.gap)} {copy.admin.gapSince(row.gap_since)}
                          </strong>
                        ) : (
                          '0'
                        )}
                      </td>
                      <td className="num">{number(row.available_for_guests)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <InkCalculator initial={board.ink} />
          </div>
        </div>
      ) : null}
      <section className="section stack">
        <h2>{copy.admin.phones}</h2>
        <Loading query={devices} />
        <div className="table-wrap">
          <table className="data">
            <thead>
              <tr>
                <th>{copy.login.deviceLabel}</th>
                <th>{copy.audit.who}</th>
                <th>{copy.admin.lastSync}</th>
                <th className="num">{copy.admin.waiting}</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {(devices.data?.devices ?? [])
                .filter((d) => d.claimed && !d.revoked)
                .map((device) => (
                  <tr key={device.id}>
                    <td>{device.label}</td>
                    <td>{device.staff ?? '-'}</td>
                    <td>
                      {device.sync_age_seconds === null
                        ? copy.admin.never
                        : age(device.sync_age_seconds * 1000)}
                    </td>
                    <td className="num">{number(device.outbox_pending)}</td>
                    <td>
                      {device.unhealthy ? (
                        <span
                          className="tag"
                          style={{ background: 'var(--amber-bg)', color: 'var(--amber-ink)' }}
                        >
                          <Icon name="warning" />
                          {copy.admin.phoneUnhealthy}
                        </span>
                      ) : (
                        <span className="muted small">{copy.admin.phoneHealthy}</span>
                      )}
                    </td>
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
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
    <div className="panel stack">
      <h3>{copy.admin.ink}</h3>
      <div className="grid3">
        <label className="field">
          <span>{copy.admin.inkPeople}</span>
          <input
            inputMode="numeric"
            value={people}
            onChange={(e) => setPeople(e.target.value.replace(/\D/g, ''))}
          />
        </label>
        <label className="field">
          <span>{copy.admin.inkFingers}</span>
          <input
            inputMode="numeric"
            value={fingers}
            onChange={(e) => setFingers(e.target.value.replace(/\D/g, ''))}
          />
        </label>
        <label className="field">
          <span>{copy.admin.inkDesks}</span>
          <input
            inputMode="numeric"
            value={desks}
            onChange={(e) => setDesks(e.target.value.replace(/\D/g, ''))}
          />
        </label>
      </div>
      <p>
        {copy.admin.inkVials}: <span className="big-number">{number(vials)}</span>
      </p>
      <p className="muted small">{copy.admin.inkFormula}</p>
    </div>
  )
}
