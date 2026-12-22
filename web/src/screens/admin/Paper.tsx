import { useMemo, useState } from 'react'
import { copy } from '../../copy/en-GB'
import { actAndWait } from '../../data/actions'
import { db } from '../../data/db'
import { useLive } from '../../data/hooks'
import type { StoredHousehold } from '../../data/types'
import { nameTokens, normaliseName, surname } from '../../lib/normalise'
import { SearchInput } from '../../ui/Field'
import { Icon } from '../../ui/Icon'
import { ActionBar, Card, EmptyState, PageHeader } from '../../ui/Layout'
import { Banner, type BannerMessage } from '../../ui/Status'

interface TickResult {
  household_id: string
  status: string
  error?: { message?: string } | null
}

/** Brief 9: after an outage, tick everyone ticked on the paper list and send one paper.catchup action. */
export function Paper() {
  const houses = useLive(
    () => db.households.filter((h) => h.status !== 'red' && !h.merged_into && h.size > 0).toArray(),
    [],
    [] as StoredHousehold[],
  )
  const [filter, setFilter] = useState('')
  const [ticked, setTicked] = useState<Set<string>>(new Set())
  const [banner, setBanner] = useState<BannerMessage | null>(null)
  const [results, setResults] = useState<TickResult[]>([])
  const [busy, setBusy] = useState(false)
  const names = useMemo(() => new Map(houses.map((h) => [h.id, h.display_name])), [houses])
  const sorted = useMemo(() => {
    const tokens = nameTokens(filter)
    return houses
      .filter((h) => tokens.every((t) => normaliseName(h.display_name).includes(t)))
      .sort(
        (a, b) =>
          surname(a.display_name).localeCompare(surname(b.display_name)) ||
          a.display_name.localeCompare(b.display_name),
      )
  }, [houses, filter])

  const send = async () => {
    if (!ticked.size || busy) return
    setBusy(true)
    const ticks = [...ticked].map((household_id) => ({ household_id }))
    const { settled } = await actAndWait('paper.catchup', { ticks }, 20_000)
    setBusy(false)
    window.scrollTo({ top: 0, behavior: 'smooth' })
    if (!settled) {
      setBanner({ kind: 'warn', title: copy.desk.savedOffline })
    } else if (settled.status !== 'done') {
      setBanner({ kind: 'warn', title: settled.error?.message ?? copy.errors.generic })
    } else {
      const applied = Number(settled.result?.applied ?? 0)
      const conflicts = Number(settled.result?.conflicts ?? 0)
      setBanner({ kind: conflicts ? 'warn' : 'done', title: copy.paper.sent(applied, conflicts) })
      setResults((settled.result?.ticks as TickResult[] | undefined) ?? [])
      setTicked(new Set())
    }
  }

  return (
    <div>
      <PageHeader title={copy.paper.title} sub={copy.paper.hint} />
      <div className="stack loose">
        <Banner message={banner} />
        {results.length ? (
          <Card title={copy.paper.resultsTitle}>
            <ul className="people">
              {results.map((r) => (
                <li key={r.household_id}>
                  <span>{names.get(r.household_id) ?? r.household_id.slice(0, 8)}</span>
                  <span className="kind">
                    {copy.paper.tickStatus[r.status] ?? r.status}
                    {r.error?.message ? `: ${r.error.message}` : ''}
                  </span>
                </li>
              ))}
            </ul>
          </Card>
        ) : null}
        <SearchInput label={copy.paper.filter} value={filter} onChange={setFilter} />
        {sorted.length === 0 ? (
          <EmptyState icon="tick" title={filter ? copy.desk.noMatch : copy.paper.nothing} />
        ) : (
          <div className="list">
            {sorted.map((house) => (
              <label key={house.id} className="list-row" style={{ cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={ticked.has(house.id)}
                  onChange={(e) => {
                    const next = new Set(ticked)
                    if (e.target.checked) next.add(house.id)
                    else next.delete(house.id)
                    setTicked(next)
                  }}
                />
                <span className="main">
                  <span className="title">{house.display_name}</span>
                  <span className="meta">
                    {house.key_type === 'church_id' ? house.key : `*****${house.key.slice(-3)}`}
                  </span>
                </span>
              </label>
            ))}
          </div>
        )}
      </div>
      <ActionBar>
        <button
          type="button"
          className="btn primary block"
          disabled={!ticked.size || busy}
          onClick={() => void send()}
        >
          <Icon name="send" />
          {copy.paper.send(ticked.size)}
        </button>
      </ActionBar>
    </div>
  )
}
