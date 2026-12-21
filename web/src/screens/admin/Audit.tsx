import { useState } from 'react'
import { copy } from '../../copy/en-GB'
import { clock } from '../../lib/format'
import { Loading, useGet } from './common'

interface AuditRow {
  id: number
  at: string
  action: string
  table: string
  staff: string | null
  device: string | null
  reason: string
}

export function Audit() {
  const [before, setBefore] = useState<number | null>(null)
  const query = useGet<{ rows: AuditRow[]; next_before: number | null }>(
    `/audit${before ? `?before=${before}` : ''}`,
  )
  return (
    <div className="stack">
      <h1>{copy.audit.title}</h1>
      <Loading query={query} />
      <div className="table-wrap">
        <table className="data">
          <thead>
            <tr>
              <th>{copy.audit.when}</th>
              <th>{copy.audit.who}</th>
              <th>{copy.audit.what}</th>
              <th>{copy.common.reason}</th>
            </tr>
          </thead>
          <tbody>
            {(query.data?.rows ?? []).map((row) => (
              <tr key={row.id}>
                <td>{clock(row.at)}</td>
                <td>
                  {row.staff ?? '-'}
                  {row.device ? <div className="muted small">{row.device}</div> : null}
                </td>
                <td>{row.action}</td>
                <td>{row.reason}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="row">
        {before ? (
          <button type="button" className="btn" onClick={() => setBefore(null)}>
            {copy.common.refresh}
          </button>
        ) : null}
        {query.data?.next_before ? (
          <button type="button" className="btn" onClick={() => setBefore(query.data!.next_before)}>
            {copy.audit.older}
          </button>
        ) : null}
      </div>
    </div>
  )
}
