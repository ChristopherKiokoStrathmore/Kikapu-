import { useMemo, useState } from 'react'
import { copy } from '../copy/en-GB'
import { actAndWait } from '../data/actions'
import { db } from '../data/db'
import { useLive, useMeta, useStore } from '../data/hooks'
import { authStore } from '../data/session'
import type { EventInfo, FlagType, Resolution, StoredFlag, StoredHousehold } from '../data/types'
import { buzz } from '../lib/device'
import { Field } from '../ui/Field'
import { HouseSummary } from '../ui/HouseCard'
import { Icon } from '../ui/Icon'
import { EmptyState, Initials, PageHeader } from '../ui/Layout'
import { Sheet } from '../ui/Sheet'
import { Banner, type BannerMessage } from '../ui/Status'

interface Choice {
  resolution: Resolution
  label: string
  merge?: boolean
}

/** What a deacon can decide for each kind of flag (api/apps/registry/services.py RESOLUTIONS_BY_TYPE). */
const CHOICES: Record<FlagType, Choice[]> = {
  church_id: [
    { resolution: 'vouched', label: copy.review.actions.vouch },
    { resolution: 'merged', label: copy.review.actions.merge, merge: true },
  ],
  shared_phone: [
    { resolution: 'confirmed', label: copy.review.actions.keepSeparate },
    { resolution: 'vouched', label: copy.review.actions.vouch },
    { resolution: 'merged', label: copy.review.actions.merge, merge: true },
  ],
  near_match: [
    { resolution: 'confirmed', label: copy.review.actions.keepSeparate },
    { resolution: 'vouched', label: copy.review.actions.vouch },
    { resolution: 'merged', label: copy.review.actions.merge, merge: true },
  ],
  possible_duplicate: [
    { resolution: 'confirmed', label: copy.review.actions.keepSeparate },
    { resolution: 'merged', label: copy.review.actions.merge, merge: true },
  ],
  large_size: [
    { resolution: 'confirmed', label: copy.review.actions.confirmLarge },
    { resolution: 'rejected', label: copy.review.actions.keepStandard },
  ],
  parked_youth: [
    { resolution: 'merged', label: copy.review.actions.merge, merge: true },
    { resolution: 'rejected', label: copy.review.actions.noParents },
  ],
  offline_conflict: [{ resolution: 'confirmed', label: copy.review.actions.checked }],
}

const ORDER: FlagType[] = [
  'church_id',
  'near_match',
  'possible_duplicate',
  'shared_phone',
  'large_size',
  'parked_youth',
  'offline_conflict',
]

function mergeTargets(flag: StoredFlag): string[] {
  const details = flag.details ?? {}
  const targets: string[] = []
  if (typeof details.other_household_id === 'string') targets.push(details.other_household_id)
  if (Array.isArray(details.candidates)) targets.push(...(details.candidates as string[]))
  return targets.filter((id) => id !== flag.household_id)
}

export function ReviewScreen() {
  const { session } = useStore(authStore)
  const event = useMeta<EventInfo | null>('event', null)
  const flags = useLive(() => db.flags.where('status').equals('open').toArray(), [], [] as StoredFlag[])
  const houses = useLive(
    async () => {
      const ids = new Set<string>()
      for (const flag of flags) {
        if (flag.household_id) ids.add(flag.household_id)
        mergeTargets(flag).forEach((id) => ids.add(id))
      }
      const rows = await db.households.bulkGet([...ids])
      return new Map(rows.filter((r): r is StoredHousehold => Boolean(r)).map((r) => [r.id, r]))
    },
    [flags],
    new Map<string, StoredHousehold>(),
  )
  const [banner, setBanner] = useState<BannerMessage | null>(null)
  const [deciding, setDeciding] = useState<{ flag: StoredFlag; choice: Choice } | null>(null)
  const grouped = useMemo(() => {
    const map = new Map<FlagType, StoredFlag[]>()
    for (const flag of flags) map.set(flag.type, [...(map.get(flag.type) ?? []), flag])
    return ORDER.filter((type) => map.has(type)).map((type) => [type, map.get(type)!] as const)
  }, [flags])

  if (!session) return null
  const allowed =
    session.staff.is_named_deacon || session.staff.role === 'admin' || session.staff.role === 'developer'
  if (!allowed) return <Banner message={{ kind: 'warn', title: copy.review.notDeacon }} />
  const own = session.staff.own_household_id

  return (
    <div className="stack loose">
      <PageHeader
        title={copy.review.title}
        sub={flags.length ? copy.review.waiting(flags.length) : undefined}
      />
      <Banner message={banner} />
      {grouped.length === 0 ? <EmptyState icon="shield" title={copy.review.empty} /> : null}
      {grouped.map(([type, list]) => (
        <section key={type} className="stack">
          <div className="row">
            <h2 className="grow">{copy.review.groups[type]}</h2>
            <span className="badge">{list.length}</span>
          </div>
          {list.map((flag) => {
            const house = flag.household_id ? houses.get(flag.household_id) : undefined
            const isOwn = Boolean(own && house && (house.id === own || house.merged_into === own))
            return (
              <div key={flag.id} className="card stack">
                {house ? (
                  <HouseSummary house={house} />
                ) : flag.person_name ? (
                  <div className="row nowrap">
                    <Initials name={flag.person_name} />
                    <strong className="grow">{flag.person_name}</strong>
                  </div>
                ) : null}
                <div className="row nowrap" style={{ alignItems: 'flex-start' }}>
                  <span className="dot-ico neutral" aria-hidden="true" style={{ marginTop: 2 }}>
                    <Icon name="info" />
                  </span>
                  <div className="grow">
                    <p className="strong">{copy.card.flags[flag.type]}</p>
                    <FlagDetails flag={flag} cutoff={event?.settings.large_cutoff ?? 6} />
                  </div>
                </div>
                {isOwn ? (
                  <Banner message={{ kind: 'orange', title: copy.review.ownFamily }} />
                ) : (
                  <div className="row">
                    {CHOICES[flag.type].map((choice) => (
                      <button
                        key={choice.resolution}
                        type="button"
                        className={choice.merge ? 'btn' : 'btn primary'}
                        onClick={() => setDeciding({ flag, choice })}
                        disabled={flag._pending?.length ? true : false}
                      >
                        {choice.label}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )
          })}
        </section>
      ))}
      {deciding ? (
        <DecideSheet
          flag={deciding.flag}
          choice={deciding.choice}
          houses={houses}
          onClose={() => setDeciding(null)}
          onDone={(message) => {
            setDeciding(null)
            setBanner(message)
            window.scrollTo({ top: 0 })
          }}
        />
      ) : null}
    </div>
  )
}

function FlagDetails({ flag, cutoff }: { flag: StoredFlag; cutoff: number }) {
  const d = flag.details ?? {}
  return (
    <div className="muted small">
      {typeof d.other_household_name === 'string' ? <p>{copy.review.other(d.other_household_name)}</p> : null}
      {typeof d.other_person_name === 'string' ? <p>{copy.review.otherPerson(d.other_person_name)}</p> : null}
      {typeof d.other_key_masked === 'string' ? <p>{d.other_key_masked}</p> : null}
      {flag.type === 'large_size' && typeof d.size === 'number' ? (
        <p>{copy.review.size(d.size, typeof d.cutoff === 'number' ? d.cutoff : cutoff)}</p>
      ) : null}
    </div>
  )
}

function DecideSheet({
  flag,
  choice,
  houses,
  onClose,
  onDone,
}: {
  flag: StoredFlag
  choice: Choice
  houses: Map<string, StoredHousehold>
  onClose: () => void
  onDone: (message: BannerMessage) => void
}) {
  const targets = mergeTargets(flag)
  const [reason, setReason] = useState('')
  const [target, setTarget] = useState(targets[0] ?? '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const submit = async () => {
    if (!reason.trim()) {
      setError(copy.common.reasonNeeded)
      return
    }
    setBusy(true)
    const { settled } = await actAndWait('flag.resolve', {
      flag_id: flag.id,
      resolution: choice.resolution,
      reason: reason.trim(),
      ...(choice.merge ? { merge_into: target } : {}),
    })
    setBusy(false)
    if (settled && settled.status !== 'done') {
      buzz('refused')
      onDone({ kind: 'warn', title: settled.error?.message ?? copy.errors.generic })
    } else {
      buzz('ok')
      onDone({ kind: 'done', title: settled ? copy.review.done : copy.desk.savedOffline })
    }
  }
  const house = flag.household_id ? houses.get(flag.household_id) : undefined
  return (
    <Sheet title={choice.label} onClose={onClose}>
      <div className="stack">
        {house ? <HouseSummary house={house} /> : null}
        {choice.merge ? (
          <Field label={copy.review.mergeInto}>
            <select value={target} onChange={(event) => setTarget(event.target.value)}>
              {targets.map((id) => (
                <option key={id} value={id}>
                  {houses.get(id)?.display_name ?? id.slice(0, 8)}
                </option>
              ))}
            </select>
          </Field>
        ) : null}
        <Field label={copy.common.reason} hint={copy.common.reasonHint}>
          <input
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            maxLength={200}
            autoFocus
          />
        </Field>
        {error ? (
          <p className="error-text" role="alert">
            <Icon name="warning" />
            {error}
          </p>
        ) : null}
      </div>
      <div className="actions">
        <button
          type="button"
          className="btn primary block"
          onClick={() => void submit()}
          disabled={busy || (choice.merge === true && !target)}
        >
          <Icon name="tick" />
          {copy.common.confirm}
        </button>
        <button type="button" className="btn quiet block" onClick={onClose}>
          {copy.common.cancel}
        </button>
      </div>
    </Sheet>
  )
}
