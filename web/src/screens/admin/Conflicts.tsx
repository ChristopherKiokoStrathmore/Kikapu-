import { useState } from 'react'
import { copy } from '../../copy/en-GB'
import { Banner, type BannerMessage } from '../../ui/Status'
import { Loading, ReasonSheet, useGet, useSend } from './common'

interface Conflict {
  id: string
  status: string
  household_name: string | null
  slip_number: number | null
  winning: { handout_id: string; device: string | null; staff: string | null; at: string | null }
  losing: { device: string | null; staff: string | null; at: string | null }
  offline: boolean
  resolution: string | null
  resolved_by: string | null
}

export function Conflicts() {
  const [showResolved, setShowResolved] = useState(false)
  const query = useGet<{ conflicts: Conflict[] }>(
    `/conflicts?status=${showResolved ? 'resolved' : 'open'}`,
    10_000,
  )
  const [banner, setBanner] = useState<BannerMessage | null>(null)
  const [settling, setSettling] = useState<Conflict | null>(null)
  const [voiding, setVoiding] = useState<Conflict | null>(null)
  const send = useSend(setBanner)
  const conflicts = query.data?.conflicts ?? []
  return (
    <div className="stack">
      <h1>{copy.nav.conflicts}</h1>
      <Banner message={banner} />
      <label className="check">
        <input type="checkbox" checked={showResolved} onChange={(e) => setShowResolved(e.target.checked)} />
        <span>{copy.admin.settled}</span>
      </label>
      <Loading query={query} />
      {!query.isLoading && conflicts.length === 0 ? <p className="muted">{copy.admin.noConflicts}</p> : null}
      {conflicts.map((conflict) => (
        <div key={conflict.id} className="card stack">
          <div className="card-title">
            {copy.admin.conflict(conflict.household_name, conflict.slip_number)}
          </div>
          <p>{copy.admin.winning(conflict.winning.device, conflict.winning.staff, conflict.winning.at)}</p>
          <p>{copy.admin.losing(conflict.losing.device, conflict.losing.staff, conflict.losing.at)}</p>
          {conflict.offline ? <Banner message={{ kind: 'warn', title: copy.admin.offlineConflict }} /> : null}
          {conflict.status === 'open' ? (
            <div className="row">
              <button type="button" className="btn primary" onClick={() => setSettling(conflict)}>
                {copy.admin.settle}
              </button>
              <button type="button" className="btn" onClick={() => setVoiding(conflict)}>
                {copy.admin.voidHandout}
              </button>
            </div>
          ) : (
            <p className="muted">
              {conflict.resolution} {conflict.resolved_by ? `(${conflict.resolved_by})` : ''}
            </p>
          )}
        </div>
      ))}
      {settling ? (
        <ReasonSheet
          title={copy.admin.settle}
          onClose={() => setSettling(null)}
          onConfirm={(reason) => {
            send.mutate({
              path: `/conflicts/${settling.id}/resolve`,
              body: { reason },
              success: copy.admin.settled,
            })
            setSettling(null)
          }}
        />
      ) : null}
      {voiding ? (
        <ReasonSheet
          title={copy.admin.voidHandout}
          onClose={() => setVoiding(null)}
          onConfirm={(reason) => {
            send.mutate({
              path: `/handouts/${voiding.winning.handout_id}/void`,
              body: { reason },
              success: copy.admin.voided,
            })
            setVoiding(null)
          }}
        />
      ) : null}
    </div>
  )
}
