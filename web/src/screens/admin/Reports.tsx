import { useState } from 'react'
import { copy } from '../../copy/en-GB'
import { download } from '../../data/api'
import { number } from '../../lib/format'
import { Icon } from '../../ui/Icon'
import { Banner, type BannerMessage } from '../../ui/Status'
import { errorMessage, Loading, Tile, useGet } from './common'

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
  { path: '/reports/donor.xlsx', name: 'kikapu-donor.xlsx', label: copy.reports.donor },
  { path: '/reports/summary.pdf', name: 'kikapu-summary.pdf', label: copy.reports.summaryPdf },
  { path: '/reports/internal.xlsx', name: 'kikapu-internal.xlsx', label: copy.reports.internal },
  { path: '/exports/fallback.pdf', name: 'kikapu-fallback.pdf', label: copy.reports.fallback },
]

export default function Reports() {
  const query = useGet<Summary>('/reports/summary', 60_000)
  const [banner, setBanner] = useState<BannerMessage | null>(null)
  const data = query.data
  const fetchFile = async (path: string, name: string) => {
    try {
      await download(path, name)
    } catch (error) {
      setBanner({ kind: 'warn', title: errorMessage(error) })
    }
  }
  return (
    <div className="stack">
      <h1>{copy.reports.title}</h1>
      <Banner message={banner} />
      <section className="stack">
        <h2>{copy.reports.downloads}</h2>
        {DOWNLOADS.map((file) => (
          <button
            key={file.path}
            type="button"
            className="btn block"
            onClick={() => void fetchFile(file.path, file.name)}
          >
            <Icon name="download" />
            {file.label}
          </button>
        ))}
      </section>
      <Loading query={query} />
      {data ? (
        <>
          <section className="stack">
            <h2>{copy.reports.headline}</h2>
            <div className="grid3">
              <Tile
                label={copy.reports.servedOf(
                  data.headline.households_served,
                  data.headline.households_registered,
                )}
                value={number(data.headline.households_served)}
              />
              <Tile
                label={copy.reports.baskets(data.headline.baskets_standard, data.headline.baskets_large)}
                value={number(data.headline.baskets_standard + data.headline.baskets_large)}
              />
              <Tile
                label={copy.reports.guestPacks(data.headline.guest_packs)}
                value={number(data.headline.guest_packs)}
              />
              <Tile
                label={copy.reports.peopleReached(data.headline.people_reached)}
                value={number(data.headline.people_reached)}
              />
            </div>
          </section>
          {data.insights.length ? (
            <section className="panel stack">
              <h2>{copy.reports.insights}</h2>
              <ul>
                {data.insights.map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
            </section>
          ) : null}
          <section className="stack">
            <h2>{copy.admin.stock}</h2>
            <div className="table-wrap">
              <table className="data">
                <thead>
                  <tr>
                    <th>{copy.admin.item}</th>
                    <th className="num">{copy.admin.delivered}</th>
                    <th className="num">{copy.admin.collected}</th>
                    <th className="num">{copy.stock.guest}</th>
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
          </section>
          <section className="stack">
            <h2>{copy.reports.activity}</h2>
            <p>{copy.reports.busiest(data.activity.busiest_hour, data.activity.busiest_share)}</p>
            <p>{copy.reports.perBasket(data.activity.average_seconds_per_basket)}</p>
            <table className="data">
              <tbody>
                {data.activity.per_hour.map((row) => (
                  <tr key={row.hour}>
                    <td>{row.label}</td>
                    <td className="num">{number(row.baskets)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
          <section className="stack">
            <h2>{copy.reports.guests}</h2>
            <p>{copy.reports.slips(data.guests.slips_issued, data.guests.served)}</p>
            <p>{copy.reports.closedAt(data.guests.closed_at_slip)}</p>
            <p>{copy.reports.ink(data.ink.calculated, data.ink.used)}</p>
            <p>{copy.reports.texts(data.texts.consented, data.texts.sent)}</p>
          </section>
        </>
      ) : null}
    </div>
  )
}
