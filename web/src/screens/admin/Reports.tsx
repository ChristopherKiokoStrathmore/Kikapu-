import { useState } from 'react'
import { copy } from '../../copy/en-GB'
import { download } from '../../data/api'
import { number, plural } from '../../lib/format'
import { Icon } from '../../ui/Icon'
import { Card, PageHeader, Stat } from '../../ui/Layout'
import { Banner, type BannerMessage } from '../../ui/Status'
import { errorMessage, Loading, useGet } from './common'

interface Summary {
  event: { name: string; date: string }
  headline: {
    households_registered: number
    households_served: number
    baskets_standard: number
    baskets_large: number
    guest_packs: number
    people_reached: number
  }
  stock: Array<{
    name: string
    delivered: number
    used_members: number
    used_guests: number
    left: number
    gap: number
  }>
  activity: {
    per_hour: Array<{ hour: number; label: string; baskets: number }>
    busiest_hour: string | null
    busiest_share: number | null
    average_seconds_per_basket: number | null
    registrations_per_desk: Record<string, number>
    late_registrations: number
  }
  guests: { slips_issued: number; served: number; closed_at_slip: number | null }
  ink: { calculated: number; used: number | null }
  texts: { consented: number; sent: number }
  insights: string[]
}

const DOWNLOADS = [
  {
    path: '/reports/donor.xlsx',
    name: 'kikapu-donor.xlsx',
    label: copy.reports.donor,
    hint: copy.reports.donorHint,
  },
  {
    path: '/reports/summary.pdf',
    name: 'kikapu-summary.pdf',
    label: copy.reports.summaryPdf,
    hint: copy.reports.summaryHint,
  },
  {
    path: '/reports/internal.xlsx',
    name: 'kikapu-internal.xlsx',
    label: copy.reports.internal,
    hint: copy.reports.internalHint,
  },
  {
    path: '/exports/fallback.pdf',
    name: 'kikapu-fallback.pdf',
    label: copy.reports.fallback,
    hint: copy.reports.fallbackHint,
  },
]

export default function Reports() {
  const query = useGet<Summary>('/reports/summary', 60_000)
  const [banner, setBanner] = useState<BannerMessage | null>(null)
  const [fetching, setFetching] = useState<string | null>(null)
  const data = query.data
  const fetchFile = async (path: string, name: string) => {
    setFetching(path)
    try {
      await download(path, name)
    } catch (error) {
      setBanner({ kind: 'warn', title: errorMessage(error) })
    } finally {
      setFetching(null)
    }
  }
  return (
    <div>
      <PageHeader
        title={copy.reports.title}
        sub={data ? `${data.event.name}, ${data.event.date}` : undefined}
      />
      <div className="stack loose">
        <Banner message={banner} />
        <Card title={copy.reports.downloads} hint={copy.reports.downloadsHint}>
          <div className="downloads">
            {DOWNLOADS.map((file) => (
              <button
                key={file.path}
                type="button"
                className="control"
                disabled={fetching === file.path}
                onClick={() => void fetchFile(file.path, file.name)}
              >
                <span className="ico" aria-hidden="true">
                  <Icon name={fetching === file.path ? 'sync' : 'download'} />
                </span>
                <span>
                  <strong>{file.label}</strong>
                  <small>{file.hint}</small>
                </span>
              </button>
            ))}
          </div>
        </Card>
        <Loading query={query} height={140} count={2} />
        {data ? (
          <>
            <div className="stats four">
              <Stat
                big
                label={copy.reports.served}
                icon="users"
                value={number(data.headline.households_served)}
                note={copy.reports.servedOf(
                  data.headline.households_served,
                  data.headline.households_registered,
                )}
              />
              <Stat
                label={copy.reports.basketsTitle}
                icon="handout"
                value={number(data.headline.baskets_standard + data.headline.baskets_large)}
                note={copy.reports.baskets(data.headline.baskets_standard, data.headline.baskets_large)}
              />
              <Stat
                label={copy.reports.guestPacksTitle}
                icon="ticket"
                value={number(data.headline.guest_packs)}
              />
              <Stat
                label={copy.reports.peopleTitle}
                icon="users"
                value={number(data.headline.people_reached)}
              />
            </div>
            {data.insights.length ? (
              <Card title={copy.reports.insights}>
                <ul className="stack tight" style={{ paddingLeft: 0, listStyle: 'none' }}>
                  {data.insights.map((line) => (
                    <li key={line} className="row nowrap" style={{ alignItems: 'flex-start' }}>
                      <span className="dot-ico neutral" aria-hidden="true" style={{ marginTop: 2 }}>
                        <Icon name="sparkle" />
                      </span>
                      <span>{line}</span>
                    </li>
                  ))}
                </ul>
              </Card>
            ) : null}
            <PerHour activity={data.activity} />
            <Card title={copy.admin.stock} flush>
              <div className="table-wrap">
                <table className="data">
                  <thead>
                    <tr>
                      <th>{copy.admin.item}</th>
                      <th className="num">{copy.admin.delivered}</th>
                      <th className="num">{copy.reports.toMembers}</th>
                      <th className="num">{copy.reports.toGuests}</th>
                      <th className="num">{copy.admin.left}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.stock.map((row) => (
                      <tr key={row.name}>
                        <td>{row.name}</td>
                        <td className="num">{number(row.delivered)}</td>
                        <td className="num">{number(row.used_members)}</td>
                        <td className="num">{number(row.used_guests)}</td>
                        <td className="num">{number(row.left)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
            <Card title={copy.reports.factsTitle}>
              <ul className="people">
                <li>
                  <span>{copy.reports.guests}</span>
                  <span className="strong">
                    {copy.reports.slips(data.guests.slips_issued, data.guests.served)}
                  </span>
                </li>
                <li>
                  <span>{copy.gate.title}</span>
                  <span className="strong">{copy.reports.closedAt(data.guests.closed_at_slip)}</span>
                </li>
                <li>
                  <span>{copy.settings.inkTitle}</span>
                  <span className="strong">{copy.reports.ink(data.ink.calculated, data.ink.used)}</span>
                </li>
                <li>
                  <span>{copy.texts.title}</span>
                  <span className="strong">{copy.reports.texts(data.texts.consented, data.texts.sent)}</span>
                </li>
              </ul>
            </Card>
          </>
        ) : null}
      </div>
    </div>
  )
}

/** Baskets per hour: one series, so one colour and no legend; the busiest hour is labelled; a table view twin. */
function PerHour({ activity }: { activity: Summary['activity'] }) {
  const [table, setTable] = useState(false)
  const rows = activity.per_hour
  const max = Math.max(1, ...rows.map((row) => row.baskets))
  const busiest = rows.reduce<(typeof rows)[number] | null>(
    (best, row) => (row.baskets > (best?.baskets ?? 0) ? row : best),
    null,
  )
  return (
    <Card
      title={copy.reports.perHourTitle}
      hint={`${copy.reports.busiest(activity.busiest_hour, activity.busiest_share)}. ${copy.reports.perBasket(activity.average_seconds_per_basket)}.`}
      actions={
        rows.length ? (
          <button type="button" className="btn small quiet" onClick={() => setTable(!table)}>
            <Icon name={table ? 'chart' : 'menu'} />
            {table ? copy.common.hideTable : copy.common.showTable}
          </button>
        ) : undefined
      }
    >
      {rows.length === 0 ? (
        <p className="muted">{copy.reports.busiest(null, null)}</p>
      ) : table ? (
        <div className="table-wrap">
          <table className="data">
            <thead>
              <tr>
                <th>{copy.reports.hour}</th>
                <th className="num">{copy.reports.basketsTitle}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.hour}>
                  <td>{row.label}</td>
                  <td className="num">{number(row.baskets)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <>
          <div className="columns" role="img" aria-label={copy.reports.chartLabel}>
            {rows.map((row) => {
              const label = `${row.label}: ${plural(row.baskets, 'basket', 'baskets')}`
              return (
                <div key={row.hour} className="col" tabIndex={0} aria-label={label}>
                  <span className="tip">{label}</span>
                  {busiest && row.hour === busiest.hour ? (
                    <span className="cap" style={{ bottom: `${(row.baskets / max) * 100}%` }}>
                      {number(row.baskets)}
                    </span>
                  ) : null}
                  <span className="bar" style={{ height: `${(row.baskets / max) * 100}%` }} />
                </div>
              )
            })}
          </div>
          <div className="axis" aria-hidden="true">
            {rows.map((row) => (
              <span key={row.hour}>{row.label}</span>
            ))}
          </div>
        </>
      )}
    </Card>
  )
}
