import { useState } from 'react'
import { copy } from '../../copy/en-GB'
import { clock } from '../../lib/format'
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
}

/** Filters by the first part of the action name, which the server matches with startswith. */
const FILTERS = [
  '',
  'household',
  'flag',
  'handout',
  'guest',
  'gate',
  'stock',
  'event',
  'device',
  'staff',
] as const

export function Audit() {
  const [before, setBefore] = useState<number | null>(null)
  const [filter, setFilter] = useState<(typeof FILTERS)[number]>('')
  const params = new URLSearchParams()
  if (before) params.set('before', String(before))
  if (filter) params.set('action', filter)
  const search = params.toString()
  const query = useGet<{ rows: AuditRow[]; next_before: number | null }>(
    `/audit${search ? `?${search}` : ''}`,
  )
  const rows = query.data?.rows ?? []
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
                setBefore(null)
              }}
            >
              {copy.audit.filters[value || 'all']}
            </button>
          ))}
        </div>
        <Card flush>
          <Loading query={query} height={48} count={6} />
          {!query.isLoading && rows.length === 0 ? (
            <EmptyState icon="history" title={copy.audit.empty} />
          ) : null}
          {rows.length ? (
            <div className="table-wrap" style={{ border: 0, borderRadius: 0 }}>
              <table className="data">
                <thead>
                  <tr>
                    <th>{copy.audit.when}</th>
                    <th>{copy.audit.what}</th>
                    <th>{copy.audit.who}</th>
                    <th>{copy.common.reason}</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row) => (
                    <tr key={row.id}>
                      <td className="num" style={{ whiteSpace: 'nowrap' }}>
                        {clock(row.at)}
                      </td>
                      <td>
                        <strong>{copy.actions[row.action] ?? row.action}</strong>
                      </td>
                      <td>
                        {row.staff ?? '-'}
                        {row.device ? <div className="muted small">{row.device}</div> : null}
                      </td>
                      <td>{row.reason || <span className="muted">-</span>}</td>
                    </tr>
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
