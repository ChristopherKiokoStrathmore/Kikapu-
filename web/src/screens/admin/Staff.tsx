import { useState } from 'react'
import { copy } from '../../copy/en-GB'
import { useStore } from '../../data/hooks'
import { authStore } from '../../data/session'
import type { Role } from '../../data/types'
import { clock } from '../../lib/format'
import { Segmented, TextField, Toggle } from '../../ui/Field'
import { Icon } from '../../ui/Icon'
import { ActionBar, Card, EmptyState, Initials, PageHeader } from '../../ui/Layout'
import { Sheet } from '../../ui/Sheet'
import { Banner, type BannerMessage } from '../../ui/Status'
import { ConfirmSheet, Loading, ReasonSheet, useGet, useSend } from './common'

interface StaffRow {
  id: string
  code: string
  name: string
  role: Role
  is_named_deacon: boolean
  must_change_pin: boolean
  active: boolean
  locked: boolean
  locked_until: string | null
  last_sign_in: string | null
}

const ROLES: Role[] = ['desk', 'lorry', 'gate', 'admin', 'developer']

type Draft = { id?: string; phone: string; name: string; role: Role; is_named_deacon: boolean }
type Ask = { kind: 'deactivate' | 'reset'; person: StaffRow } | null

/** Part 4: add, edit, deactivate and reactivate staff, and reset a PIN to the default. Admin and developer. */
export function StaffScreen() {
  const { session } = useStore(authStore)
  const staff = useGet<{ staff: StaffRow[] }>('/staff', 30_000)
  const [banner, setBanner] = useState<BannerMessage | null>(null)
  const [draft, setDraft] = useState<Draft | null>(null)
  const [ask, setAsk] = useState<Ask>(null)
  const send = useSend((message) => {
    setBanner(message)
    if (message.kind === 'done') setDraft(null)
  })
  const rows = [...(staff.data?.staff ?? [])].sort(
    (a, b) => Number(b.active) - Number(a.active) || a.name.localeCompare(b.name),
  )

  const save = () => {
    if (!draft) return
    const body = { name: draft.name, role: draft.role, is_named_deacon: draft.is_named_deacon }
    if (draft.id) send.mutate({ path: `/staff/${draft.id}`, body, success: copy.staff.saved })
    else send.mutate({ path: '/staff', body: { ...body, phone: draft.phone }, success: copy.staff.added })
  }

  return (
    <div>
      <PageHeader
        title={copy.staff.title}
        sub={copy.staff.sub}
        actions={
          <button
            type="button"
            className="btn primary"
            onClick={() => setDraft({ phone: '', name: '', role: 'desk', is_named_deacon: false })}
          >
            <Icon name="userPlus" />
            {copy.staff.add}
          </button>
        }
      />
      <div className="stack loose">
        <Banner message={banner} />
        <Card title={copy.staff.listTitle} hint={copy.staff.listHint} flush>
          <Loading query={staff} height={64} count={4} />
          {staff.data && rows.length === 0 ? <EmptyState icon="users" title={copy.staff.none} /> : null}
          <div className="list">
            {rows.map((person) => (
              <div key={person.id} className={`list-row wrap${person.active ? '' : ' muted'}`}>
                <Initials name={person.name} />
                <span className="main">
                  <span className="title">{person.name}</span>
                  <span className="chips mt-s">
                    <span className="chip">{person.code}</span>
                    <span className="chip">{copy.roles[person.role] ?? person.role}</span>
                    {person.is_named_deacon ? (
                      <span className="chip">
                        <Icon name="shield" />
                        {copy.phones.deacon}
                      </span>
                    ) : null}
                    {!person.active ? (
                      <span className="chip">
                        <Icon name="power" />
                        {copy.staff.inactive}
                      </span>
                    ) : null}
                    {person.locked && person.locked_until ? (
                      <span className="chip amber">
                        <Icon name="lock" />
                        {copy.phones.lockedUntil(person.locked_until)}
                      </span>
                    ) : null}
                    {person.must_change_pin ? (
                      <span className="chip amber">
                        <Icon name="key" />
                        {copy.staff.defaultPin}
                      </span>
                    ) : null}
                    <span className="chip">
                      <Icon name="clock" />
                      {person.last_sign_in
                        ? copy.staff.lastSignIn(clock(person.last_sign_in))
                        : copy.staff.never}
                    </span>
                  </span>
                </span>
                <span className="actions">
                  <button
                    type="button"
                    className="btn small"
                    onClick={() =>
                      setDraft({
                        id: person.id,
                        phone: person.code,
                        name: person.name,
                        role: person.role,
                        is_named_deacon: person.is_named_deacon,
                      })
                    }
                  >
                    <Icon name="edit" />
                    {copy.staff.edit}
                  </button>
                  {person.locked ? (
                    <button
                      type="button"
                      className="btn small"
                      onClick={() =>
                        send.mutate({
                          path: `/staff/${person.id}/unlock`,
                          body: {},
                          success: copy.phones.unlocked,
                        })
                      }
                    >
                      <Icon name="unlock" />
                      {copy.phones.unlock}
                    </button>
                  ) : null}
                  <button
                    type="button"
                    className="btn small quiet"
                    onClick={() => setAsk({ kind: 'reset', person })}
                  >
                    <Icon name="key" />
                    {copy.staff.resetPin}
                  </button>
                  {person.active ? (
                    person.id !== session?.staff.id ? (
                      <button
                        type="button"
                        className="btn small quiet"
                        onClick={() => setAsk({ kind: 'deactivate', person })}
                      >
                        <Icon name="power" />
                        {copy.staff.deactivate}
                      </button>
                    ) : null
                  ) : (
                    <button
                      type="button"
                      className="btn small"
                      onClick={() =>
                        send.mutate({
                          path: `/staff/${person.id}/reactivate`,
                          body: {},
                          success: copy.staff.reactivated,
                        })
                      }
                    >
                      <Icon name="play" />
                      {copy.staff.reactivate}
                    </button>
                  )}
                </span>
              </div>
            ))}
          </div>
        </Card>
      </div>

      {draft ? (
        <Sheet
          title={draft.id ? copy.staff.editTitle(draft.name) : copy.staff.add}
          onClose={() => setDraft(null)}
        >
          <div className="stack">
            <Banner message={banner?.kind === 'warn' ? banner : null} />
            {draft.id ? (
              <p className="muted">{copy.staff.phoneFixed(draft.phone)}</p>
            ) : (
              <TextField
                label={copy.staff.phone}
                hint={copy.staff.phoneHint}
                value={draft.phone}
                onChange={(event) => setDraft({ ...draft, phone: event.target.value })}
                type="tel"
                inputMode="tel"
                autoComplete="off"
                required
              />
            )}
            <TextField
              label={copy.staff.name}
              value={draft.name}
              onChange={(event) => setDraft({ ...draft, name: event.target.value })}
              autoComplete="off"
              autoCapitalize="words"
              required
            />
            <Segmented
              label={copy.staff.role}
              value={draft.role}
              options={ROLES.map((role) => ({ value: role, label: copy.roles[role] }))}
              onChange={(role) => setDraft({ ...draft, role })}
            />
            <Toggle
              label={copy.staff.deacon}
              hint={copy.staff.deaconHint}
              checked={draft.is_named_deacon}
              onChange={(is_named_deacon) => setDraft({ ...draft, is_named_deacon })}
            />
            {!draft.id ? <p className="muted small">{copy.staff.defaultPinHint}</p> : null}
            <ActionBar>
              <button type="button" className="btn" onClick={() => setDraft(null)}>
                {copy.common.cancel}
              </button>
              <button
                type="button"
                className="btn primary"
                disabled={
                  send.isPending || draft.name.trim().length < 2 || (!draft.id && !draft.phone.trim())
                }
                onClick={save}
              >
                <Icon name="tick" />
                {draft.id ? copy.staff.save : copy.staff.add}
              </button>
            </ActionBar>
          </div>
        </Sheet>
      ) : null}

      {ask?.kind === 'reset' ? (
        <ConfirmSheet
          title={copy.staff.resetTitle(ask.person.name)}
          body={copy.staff.resetHint}
          confirmLabel={copy.staff.resetPin}
          confirmIcon="key"
          onClose={() => setAsk(null)}
          onConfirm={() => {
            send.mutate({ path: `/staff/${ask.person.id}/reset-pin`, body: {}, success: copy.staff.reset })
            setAsk(null)
          }}
        />
      ) : null}
      {ask?.kind === 'deactivate' ? (
        <ReasonSheet
          title={copy.staff.deactivateTitle(ask.person.name)}
          body={<p className="muted">{copy.staff.deactivateHint}</p>}
          confirmLabel={copy.staff.deactivate}
          confirmIcon="power"
          onClose={() => setAsk(null)}
          onConfirm={(reason) => {
            send.mutate({
              path: `/staff/${ask.person.id}/revoke`,
              body: { reason },
              success: copy.staff.deactivated,
            })
            setAsk(null)
          }}
        />
      ) : null}
    </div>
  )
}
