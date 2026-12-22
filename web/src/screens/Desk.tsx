import { useState } from 'react'
import { copy } from '../copy/en-GB'
import { actAndWait } from '../data/actions'
import { db } from '../data/db'
import { useLive, useStore } from '../data/hooks'
import { authStore, takeChurchId } from '../data/session'
import type { OutboxItem, PersonKind, StoredHousehold, StoredPerson } from '../data/types'
import { buzz } from '../lib/device'
import { displayPhone, nameTokens, normaliseName, tryNormalisePhone } from '../lib/normalise'
import { uuid7 } from '../lib/uuid7'
import { SearchInput, Segmented, TextField } from '../ui/Field'
import { HouseCard, HouseRow, HouseSummary } from '../ui/HouseCard'
import { Icon } from '../ui/Icon'
import { ActionBar, Card, EmptyState, Initials, PageHeader } from '../ui/Layout'
import { Sheet } from '../ui/Sheet'
import { Banner, type BannerMessage } from '../ui/Status'
import { useSearch } from '../ui/useSearch'

interface PersonDraft {
  id: string
  full_name: string
  kind: PersonKind
  phone: string
  parent1_name: string
  parent1_phone: string
  parent2_name: string
  parent2_phone: string
  parents_elsewhere: boolean
}

const blankPerson = (kind: PersonKind = 'adult'): PersonDraft => ({
  id: uuid7(),
  full_name: '',
  kind,
  phone: '',
  parent1_name: '',
  parent1_phone: '',
  parent2_name: '',
  parent2_phone: '',
  parents_elsewhere: false,
})

type Form =
  | { mode: 'household'; keyType: 'phone' | 'church_id'; key: string; people: PersonDraft[] }
  | { mode: 'person'; householdId: string | null; person: PersonDraft }

const kindOptions = (['adult', 'youth', 'child'] as const).map((value) => ({
  value,
  label: copy.card.kinds[value],
}))

/** The local search returns at most this many; say so, so nobody scrolls looking for a family below it. */
const SEARCH_LIMIT = 30

function personPayload(draft: PersonDraft, withParents: boolean): Record<string, unknown> {
  const payload: Record<string, unknown> = {
    id: draft.id,
    full_name: draft.full_name.trim(),
    kind: draft.kind,
  }
  const own = tryNormalisePhone(draft.phone)
  if (own) payload.phone = own
  if (withParents && draft.kind === 'youth') {
    payload.parent1_name = draft.parent1_name.trim()
    payload.parent2_name = draft.parent2_name.trim()
    payload.parent1_phone = tryNormalisePhone(draft.parent1_phone)
    payload.parent2_phone = tryNormalisePhone(draft.parent2_phone)
    payload.parents_elsewhere = draft.parents_elsewhere
  }
  return payload
}

/** Re-check on save (docs/decisions.md D35): the same name already on this phone's copy, in another house. */
async function sameNameElsewhere(
  names: string[],
  exceptHouse: string | null,
): Promise<{ person: StoredPerson; house: StoredHousehold | undefined } | null> {
  for (const name of names) {
    const norm = normaliseName(name)
    if (!norm) continue
    const match = await db.people
      .where('name_norm')
      .equals(norm)
      .filter((p) => p.household_id !== exceptHouse)
      .first()
    if (match) {
      return {
        person: match,
        house: match.household_id ? await db.households.get(match.household_id) : undefined,
      }
    }
  }
  return null
}

function outcomeBanner(settled: OutboxItem | null, savedName: string): BannerMessage {
  if (!settled) return { kind: 'neutral', title: copy.desk.savedOffline }
  if (settled.status === 'done') {
    const link = settled.result?.link as string | undefined
    if (link && link !== 'linked') {
      return { kind: 'orange', title: copy.desk.saved(savedName), body: copy.desk.linkResults[link] }
    }
    const flags = (settled.result?.flags as Array<{ type: string }> | undefined) ?? []
    if (flags.length) return { kind: 'orange', title: copy.desk.saved(savedName), body: copy.status.orange }
    return {
      kind: 'done',
      title: copy.desk.saved(savedName),
      body: link ? copy.desk.linkResults.linked : undefined,
    }
  }
  return { kind: 'warn', title: copy.desk.refused(settled.error?.message ?? copy.errors.generic) }
}

export function DeskScreen() {
  const { session } = useStore(authStore)
  const [searchBy, setSearchBy] = useState<'phone' | 'name'>('phone')
  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState<string | null>(null)
  const [form, setForm] = useState<Form | null>(null)
  const [banner, setBanner] = useState<BannerMessage | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [churchId, setChurchId] = useState<string | null>(null)
  const [linkPrompt, setLinkPrompt] = useState<{
    person: StoredPerson
    house: StoredHousehold | undefined
    proceed: () => void
  } | null>(null)
  const results = useSearch(query, null, SEARCH_LIMIT)
  const selectedHouse = useLive(
    () => (selected ? db.households.get(selected) : undefined),
    [selected],
    undefined,
  )
  const e164 = searchBy === 'phone' ? tryNormalisePhone(query) : null
  const exactHouse = results.find((r) => r.house && r.house.key === e164)

  const reset = () => {
    setForm(null)
    setError(null)
    setChurchId(null)
  }

  const startHousehold = (keyType: 'phone' | 'church_id', key: string) => {
    setBanner(null)
    setSelected(null)
    setForm({ mode: 'household', keyType, key, people: [blankPerson()] })
    window.scrollTo({ top: 0 })
  }

  const noPhone = async () => {
    const id = await takeChurchId()
    setChurchId(id)
    startHousehold('church_id', id)
  }

  const save = async (skipCheck = false) => {
    if (!form || busy) return
    setError(null)
    const drafts = form.mode === 'household' ? form.people.filter((p) => p.full_name.trim()) : [form.person]
    if (drafts.length === 0 || drafts.some((p) => nameTokens(p.full_name).length < 2)) {
      setError(copy.desk.needName)
      return
    }
    if (form.mode === 'household' && form.keyType === 'phone' && !tryNormalisePhone(form.key)) {
      setError(copy.desk.needPhone)
      return
    }
    if (!skipCheck) {
      const exceptHouse = form.mode === 'person' ? form.householdId : null
      const match = await sameNameElsewhere(
        drafts.map((d) => d.full_name),
        exceptHouse,
      )
      if (match) {
        setLinkPrompt({ ...match, proceed: () => void save(true) })
        return
      }
    }
    setBusy(true)
    try {
      const first = drafts[0]!.full_name.trim()
      if (form.mode === 'household') {
        const id = uuid7()
        const key = form.keyType === 'phone' ? tryNormalisePhone(form.key)! : form.key
        const { settled } = await actAndWait('household.create', {
          id,
          key_type: form.keyType,
          key,
          people: drafts.map((d) => personPayload(d, false)),
        })
        setBanner(outcomeBanner(settled, first))
        buzz(settled && settled.status !== 'done' ? 'refused' : 'ok')
        if (!settled || settled.status === 'done') {
          setSelected(id)
          setQuery('')
        }
      } else {
        const { settled } = await actAndWait('person.add', {
          ...personPayload(form.person, form.householdId === null),
          ...(form.householdId ? { household_id: form.householdId } : {}),
        })
        setBanner(outcomeBanner(settled, first))
        buzz(settled && settled.status !== 'done' ? 'refused' : 'ok')
        const joined = (settled?.result?.household_id as string | undefined) ?? form.householdId
        if (joined) setSelected(joined)
      }
      reset()
      window.scrollTo({ top: 0 })
    } finally {
      setBusy(false)
    }
  }

  if (!session) return null
  const searching = query.trim().length >= 2 && !selectedHouse

  return (
    <div className="stack loose">
      <PageHeader title={copy.desk.title} sub={form ? undefined : copy.desk.searchHint} />
      <Banner message={banner} />
      {form ? (
        <FormView
          form={form}
          setForm={setForm}
          churchId={churchId}
          error={error}
          busy={busy}
          onSave={() => void save()}
          onCancel={reset}
        />
      ) : (
        <>
          <div className="stack">
            <Segmented
              label={copy.common.search}
              value={searchBy}
              onChange={(value) => {
                setSearchBy(value)
                setQuery('')
              }}
              options={[
                { value: 'phone', label: copy.desk.usePhone, icon: 'phone' },
                { value: 'name', label: copy.desk.useName, icon: 'user' },
              ]}
            />
            <SearchInput
              label={searchBy === 'phone' ? copy.desk.searchPhone : copy.desk.searchName}
              value={query}
              onChange={(next) => {
                setQuery(next)
                setSelected(null)
              }}
              inputMode={searchBy === 'phone' ? 'tel' : 'text'}
            />
          </div>
          {selectedHouse ? (
            <HouseCard house={selectedHouse}>
              <div className="row">
                <button
                  type="button"
                  className="btn primary"
                  onClick={() =>
                    setForm({ mode: 'person', householdId: selectedHouse.id, person: blankPerson('youth') })
                  }
                >
                  <Icon name="userPlus" />
                  {copy.desk.addPerson}
                </button>
                <button type="button" className="btn quiet" onClick={() => setSelected(null)}>
                  {copy.common.close}
                </button>
              </div>
            </HouseCard>
          ) : null}
          {searching ? (
            results.length === 0 ? (
              <EmptyState icon="search" title={copy.desk.noMatch} body={copy.desk.noMatchHint} />
            ) : (
              <div className="list">
                {results.map(({ hit, house, person }) =>
                  house ? (
                    <HouseRow key={hit.id} house={house} onSelect={() => setSelected(house.id)} />
                  ) : person ? (
                    <div key={hit.id} className="list-row">
                      <Initials name={person.full_name} />
                      <span className="main">
                        <span className="title">{person.full_name}</span>
                        <span className="meta">{copy.desk.parked(person.full_name)}</span>
                      </span>
                    </div>
                  ) : null,
                )}
                {results.length >= SEARCH_LIMIT ? (
                  <div className="list-note">{copy.common.moreMatches(SEARCH_LIMIT)}</div>
                ) : null}
              </div>
            )
          ) : null}
          {!searching && !selectedHouse ? (
            <EmptyState icon="users" title={copy.desk.startTitle} body={copy.desk.startBody} />
          ) : null}
          <ActionBar>
            {e164 && !exactHouse ? (
              <button
                type="button"
                className="btn primary block"
                onClick={() => startHousehold('phone', e164)}
              >
                <Icon name="plus" />
                {copy.desk.newWithPhone(displayPhone(e164))}
              </button>
            ) : null}
            <div className="grid2">
              <button type="button" className="btn small" onClick={() => void noPhone()}>
                <Icon name="ticket" />
                {copy.desk.noPhone}
              </button>
              <button
                type="button"
                className="btn small"
                onClick={() => {
                  setBanner(null)
                  setForm({ mode: 'person', householdId: null, person: blankPerson('youth') })
                  window.scrollTo({ top: 0 })
                }}
              >
                <Icon name="user" />
                {copy.desk.youthAlone}
              </button>
            </div>
          </ActionBar>
        </>
      )}
      {linkPrompt ? (
        <Sheet
          title={copy.desk.linkPrompt(
            linkPrompt.person.full_name,
            linkPrompt.person.device_label,
            linkPrompt.person.created_at,
          )}
          onClose={() => setLinkPrompt(null)}
        >
          {linkPrompt.house ? <HouseSummary house={linkPrompt.house} /> : null}
          <div className="actions">
            <button
              type="button"
              className="btn primary block"
              onClick={() => {
                const house = linkPrompt.house
                setLinkPrompt(null)
                reset()
                if (house) setSelected(house.id)
              }}
            >
              {copy.desk.linkYes}
            </button>
            <button
              type="button"
              className="btn block"
              onClick={() => {
                const proceed = linkPrompt.proceed
                setLinkPrompt(null)
                proceed()
              }}
            >
              {copy.desk.linkNo}
            </button>
          </div>
        </Sheet>
      ) : null}
    </div>
  )
}

function FormView({
  form,
  setForm,
  churchId,
  error,
  busy,
  onSave,
  onCancel,
}: {
  form: Form
  setForm: (form: Form) => void
  churchId: string | null
  error: string | null
  busy: boolean
  onSave: () => void
  onCancel: () => void
}) {
  const house = useLive(
    () => (form.mode === 'person' && form.householdId ? db.households.get(form.householdId) : undefined),
    [form.mode === 'person' ? form.householdId : null],
    undefined,
  )
  const updatePerson = (index: number, patch: Partial<PersonDraft>) => {
    if (form.mode === 'household') {
      setForm({ ...form, people: form.people.map((p, i) => (i === index ? { ...p, ...patch } : p)) })
    } else {
      setForm({ ...form, person: { ...form.person, ...patch } })
    }
  }
  const people = form.mode === 'household' ? form.people : [form.person]
  const alone = form.mode === 'person' && form.householdId === null
  return (
    <form
      className="stack loose"
      onSubmit={(event) => {
        event.preventDefault()
        onSave()
      }}
    >
      {form.mode === 'household' ? (
        form.keyType === 'church_id' ? (
          <div className="banner info">
            <span className="ico" aria-hidden="true">
              <Icon name="ticket" />
            </span>
            <div className="grow">
              <p>{copy.desk.churchIdTitle(churchId ?? form.key)}</p>
              <p className="sub">{copy.desk.churchIdWrite(churchId ?? form.key)}</p>
            </div>
          </div>
        ) : (
          <Card>
            <div className="eyebrow">{copy.desk.keyLabel}</div>
            <div className="hero-figure num" style={{ fontSize: 40, marginTop: 6 }}>
              {displayPhone(form.key)}
            </div>
          </Card>
        )
      ) : house ? (
        <h2>{copy.desk.addToHouse(house.display_name)}</h2>
      ) : (
        <h2>{copy.desk.youthAlone}</h2>
      )}
      {people.map((person, index) => (
        <Card
          key={person.id}
          title={people.length > 1 ? copy.desk.person(index + 1) : undefined}
          actions={
            form.mode === 'household' && form.people.length > 1 ? (
              <button
                type="button"
                className="btn small quiet"
                onClick={() => setForm({ ...form, people: form.people.filter((_, i) => i !== index) })}
              >
                <Icon name="trash" />
                {copy.common.remove}
              </button>
            ) : undefined
          }
        >
          <div className="stack">
            <TextField
              label={copy.desk.personName}
              value={person.full_name}
              onChange={(event) => updatePerson(index, { full_name: event.target.value })}
              autoComplete="off"
              autoCapitalize="words"
              autoFocus={index === people.length - 1}
            />
            <div className="field">
              <span className="label">{copy.desk.personKind}</span>
              <Segmented
                label={copy.desk.personKind}
                value={person.kind}
                options={kindOptions}
                onChange={(kind) => updatePerson(index, { kind })}
              />
            </div>
            {person.kind !== 'child' ? (
              <TextField
                label={copy.desk.personPhone}
                optional
                value={person.phone}
                onChange={(event) => updatePerson(index, { phone: event.target.value })}
                inputMode="tel"
                autoComplete="off"
              />
            ) : null}
            {alone && person.kind === 'youth' ? (
              <>
                <hr className="hairline" />
                <TextField
                  label={copy.desk.parent1}
                  value={person.parent1_name}
                  onChange={(event) => updatePerson(index, { parent1_name: event.target.value })}
                  autoCapitalize="words"
                />
                <TextField
                  label={copy.desk.parentPhone}
                  value={person.parent1_phone}
                  onChange={(event) => updatePerson(index, { parent1_phone: event.target.value })}
                  inputMode="tel"
                />
                <TextField
                  label={copy.desk.parent2}
                  optional
                  value={person.parent2_name}
                  onChange={(event) => updatePerson(index, { parent2_name: event.target.value })}
                  autoCapitalize="words"
                />
                <TextField
                  label={copy.desk.parentPhone}
                  optional
                  value={person.parent2_phone}
                  onChange={(event) => updatePerson(index, { parent2_phone: event.target.value })}
                  inputMode="tel"
                />
                <label className="check">
                  <input
                    type="checkbox"
                    checked={person.parents_elsewhere}
                    onChange={(event) => updatePerson(index, { parents_elsewhere: event.target.checked })}
                  />
                  <span>{copy.desk.parentsElsewhere}</span>
                </label>
              </>
            ) : null}
          </div>
        </Card>
      ))}
      {form.mode === 'household' ? (
        <button
          type="button"
          className="btn dashed block"
          onClick={() => setForm({ ...form, people: [...form.people, blankPerson('youth')] })}
        >
          <Icon name="plus" />
          {copy.desk.addAnother}
        </button>
      ) : null}
      {error ? (
        <p className="error-text" role="alert">
          <Icon name="warning" />
          {error}
        </p>
      ) : null}
      <ActionBar>
        <button type="submit" className="btn primary block" disabled={busy}>
          <Icon name="tick" />
          {busy
            ? copy.common.saving
            : form.mode === 'household'
              ? copy.desk.saveHousehold
              : copy.desk.savePerson}
        </button>
        <button type="button" className="btn quiet block small" onClick={onCancel}>
          {copy.common.cancel}
        </button>
      </ActionBar>
    </form>
  )
}
