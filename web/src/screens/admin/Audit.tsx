import { Fragment, useState } from 'react'
import { copy } from '../../copy/en-GB'
import { clock } from '../../lib/format'
import { Field } from '../../ui/Field'
import { Icon } from '../../ui/Icon'
import { Card, EmptyState, PageHeader } from '../../ui/Layout'
import { Loading, useGet } from './common'

interface AuditRow {
  id: number
  at: string
  action: string
  table: string
  staff: string | null
  staff_code?: string | null
  device: string | null
  reason: string
  before: unknown
  after: unknown
}

/** Filters by the first part of the action name, which the server matches with startswith. */
const FILTERS = [
  '',
  'auth',
  'household',
  'flag',
  'handout',
  'guest',
  'gate',
  'stock',
  'event',
  'device',
  'staff',
  'developer',
] as const

const PERIODS = { all: 0, hour: 60, today: 24 * 60 } as const
type Period = keyof typeof PERIODS

export function Audit() {
  const [before, setBefore] = useState<number | null>(null)
  const [filter, setFilter] = useState<(typeof FILTERS)[number]>('')
  const [staffId, setStaffId] = useState('')
  const [deviceId, setDeviceId] = useState('')
  const [period, setPeriod] = useState<Period>('all')
  const [open, setOpen] = useState<number | null>(null)
  const staff = useGet<{ staff: Array<{ id: string; name: string }> }>('/staff')
  const devices = useGet<{ devices: Array<{ id: string; label: string }> }>('/devices')
  const params = new URLSearchParams()
  if (before) params.set('before', String(before))
  if (filter) params.set('action', filter)
  if (staffId) params.set('staff', staffId)
  if (deviceId) params.set('device', deviceId)
  if (PERIODS[period]) {
    // Rounded to the minute so the query key stays stable between renders.
    const since = Math.floor((Date.now() - PERIODS[period] * 60_000) / 60_000) * 60_000
    params.set('since', new Date(since).toISOString())
  }
  const search = params.toString()
  const query = useGet<{ rows: AuditRow[]; next_before: number | null }>(
    `/audit${search ? `?${search}` : ''}`,
  )
  const rows = query.data?.rows ?? []
  const reset = () => setBefore(null)
  return (
    <div>
      <PageHeader title={copy.audit.title} sub={copy.audit.sub} />
      <div className="stack loose">
        <div className="chips" role="group" aria-label={copy.audit.filter}>
          {FILTERS.map((value) => (
            <button
              key={value || 'all'}
              type="button"
              className={`chip${filter === value ? ' selected' : ''}`}
              aria-pressed={filter === value}
              onClick={() => {
                setFilter(value)
                reset()
              }}
            >
              {copy.audit.filters[value || 'all']}
            </button>
          ))}
        </div>
        <div className="grid-auto">
          <Field label={copy.audit.who}>
            <select
              value={staffId}
              onChange={(e) => {
                setStaffId(e.target.value)
                reset()
              }}
            >
              <option value="">{copy.audit.anyone}</option>
              {(staff.data?.staff ?? []).map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label={copy.audit.phone}>
            <select
              value={deviceId}
              onChange={(e) => {
                setDeviceId(e.target.value)
                reset()
              }}
            >
              <option value="">{copy.audit.anyPhone}</option>
              {(devices.data?.devices ?? []).map((d) => (
                <option key={d.id} value={d.id}>
                  {d.label}
                </option>
              ))}
            </select>
          </Field>
          <Field label={copy.audit.when}>
            <select
              value={period}
              onChange={(e) => {
                setPeriod(e.target.value as Period)
                reset()
              }}
            >
              {(Object.keys(PERIODS) as Period[]).map((p) => (
                <option key={p} value={p}>
                  {copy.audit.periods[p]}
                </option>
              ))}
            </select>
          </Field>
        </div>
        <Card flush>
          <Loading query={query} height={48} count={6} />
          {!query.isLoading && rows.length === 0 ? (
            <EmptyState icon="history" title={copy.audit.empty} />
          ) : null}
          {rows.length ? (
            <div className="table-wrap">
              <table className="data">
                <thead>
                  <tr>
                    <th>{copy.audit.when}</th>
                    <th>{copy.audit.what}</th>
                    <th>{copy.audit.who}</th>
                    <th>{copy.common.reason}</th>
                    <th>
                      <span className="sr-only">{copy.audit.details}</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row) => (
                    <Fragment key={row.id}>
                      <tr>
                        <td className="num nowrap-cell">{clock(row.at)}</td>
                        <td>
                          <strong>{copy.actions[row.action] ?? row.action}</strong>
                        </td>
                        <td>
                          {row.staff ?? '-'}
                          {row.device ? <div className="muted small">{row.device}</div> : null}
                        </td>
                        <td>{row.reason || <span className="muted">-</span>}</td>
                        <td>
                          {row.before != null || row.after != null ? (
                            <button
                              type="button"
                              className="btn small quiet"
                              aria-expanded={open === row.id}
                              onClick={() => setOpen(open === row.id ? null : row.id)}
                            >
                              {open === row.id ? copy.audit.hide : copy.audit.details}
                            </button>
                          ) : null}
                        </td>
                      </tr>
                      {open === row.id ? (
                        <tr>
                          <td colSpan={5}>
                            <div className="grid2">
                              <div>
                                <div className="eyebrow">{copy.audit.before}</div>
                                <pre className="json">{JSON.stringify(row.before, null, 2) ?? '-'}</pre>
                              </div>
                              <div>
                                <div className="eyebrow">{copy.audit.after}</div>
                                <pre className="json">{JSON.stringify(row.after, null, 2) ?? '-'}</pre>
                              </div>
                            </div>
                          </td>
                        </tr>
                      ) : null}
                    </Fragment>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}
        </Card>
        <div className="row">
          {before ? (
            <button type="button" className="btn" onClick={() => setBefore(null)}>
              <Icon name="sync" />
              {copy.audit.newest}
            </button>
          ) : null}
          {query.data?.next_before ? (
            <button type="button" className="btn" onClick={() => setBefore(query.data!.next_before)}>
              <Icon name="history" />
              {copy.audit.older}
            </button>
          ) : null}
        </div>
      </div>
    </div>
  )
}
