import { useState } from 'react'
import { copy } from '../../copy/en-GB'
import { clock } from '../../lib/format'
import { Segmented } from '../../ui/Field'
import { Icon } from '../../ui/Icon'
import { EmptyState, PageHeader } from '../../ui/Layout'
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
  const [view, setView] = useState<'open' | 'resolved'>('open')
  const query = useGet<{ conflicts: Conflict[] }>(`/conflicts?status=${view}`, 10_000)
  const [banner, setBanner] = useState<BannerMessage | null>(null)
  const [settling, setSettling] = useState<Conflict | null>(null)
  const [voiding, setVoiding] = useState<Conflict | null>(null)
  const send = useSend((message) => {
    setBanner(message)
    window.scrollTo({ top: 0, behavior: 'smooth' })
  })
  const conflicts = query.data?.conflicts ?? []
  return (
    <div>
      <PageHeader title={copy.nav.conflicts} sub={copy.admin.conflictsSub} />
      <div className="stack loose">
        <Segmented
          label={copy.nav.conflicts}
          value={view}
          onChange={setView}
          options={[
            { value: 'open', label: copy.admin.openTab, icon: 'alert' },
            { value: 'resolved', label: copy.admin.settledTab, icon: 'tick' },
          ]}
        />
        <Banner message={banner} />
        <Loading query={query} height={150} count={2} />
        {!query.isLoading && conflicts.length === 0 ? (
          <EmptyState icon="tick" title={view === 'open' ? copy.admin.noConflicts : copy.admin.noSettled} />
        ) : null}
        {conflicts.map((conflict) => (
          <div key={conflict.id} className="card stack">
            <div className="row">
              <h2 className="grow">{copy.admin.conflict(conflict.household_name, conflict.slip_number)}</h2>
              {conflict.offline ? (
                <span className="chip amber">
                  <Icon name="cloudOff" />
                  {copy.admin.offlineTag}
                </span>
              ) : null}
            </div>
            <ul className="people">
              <li>
                <span className="row nowrap">
                  <span className="dot-ico neutral" aria-hidden="true">
                    <Icon name="tick" />
                  </span>
                  <span>
                    <strong>{copy.admin.firstLabel}</strong>{' '}
                    {copy.admin.who(conflict.winning.device, conflict.winning.staff)}
                  </span>
                </span>
                <span className="muted small num">{clock(conflict.winning.at)}</span>
              </li>
              <li>
                <span className="row nowrap">
                  <span className="dot-ico neutral" aria-hidden="true">
                    <Icon name="cross" />
                  </span>
                  <span>
                    <strong>{copy.admin.refusedLabel}</strong>{' '}
                    {copy.admin.who(conflict.losing.device, conflict.losing.staff)}
                  </span>
                </span>
                <span className="muted small num">{clock(conflict.losing.at)}</span>
              </li>
            </ul>
            {conflict.offline ? (
              <Banner message={{ kind: 'warn', title: copy.admin.offlineConflict }} />
            ) : null}
            {conflict.status === 'open' ? (
              <div className="row">
                <button type="button" className="btn primary" onClick={() => setSettling(conflict)}>
                  <Icon name="tick" />
                  {copy.admin.settle}
                </button>
                <button type="button" className="btn" onClick={() => setVoiding(conflict)}>
                  <Icon name="cross" />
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
      </div>
      {settling ? (
        <ReasonSheet
          title={copy.admin.settle}
          body={<p className="muted">{copy.admin.settleHint}</p>}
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
          body={<p className="muted">{copy.admin.voidHint}</p>}
          confirmIcon="cross"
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
