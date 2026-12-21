import { useEffect, useState } from 'react'
import { copy } from '../../copy/en-GB'
import { api, ApiFailure } from '../../data/api'
import { setMeta } from '../../data/db'
import type { EventInfo, SurnameRange } from '../../data/types'
import { Field, TextField } from '../../ui/Field'
import { Banner, type BannerMessage } from '../../ui/Status'
import { errorMessage, Loading, ReasonSheet, useGet, useSend } from './common'

interface Preview {
  standard: number
  large: number
  stock_entered: boolean
  all_covered: boolean
  guest_packs: number
}

type Draft = Record<string, string | boolean | SurnameRange[]>

const NUMBER_FIELDS = [
  'large_cutoff',
  'warn_minutes',
  'warn_floor',
  'idle_lock_minutes',
  'fingers_per_vial',
  'desks',
  'expected_guest_ratio',
] as const

function toDraft(settings: EventInfo['settings']): Draft {
  const draft: Draft = {}
  for (const key of NUMBER_FIELDS) draft[key] = String(settings[key] ?? '')
  draft.close_rule = String(settings.close_rule ?? 'packs_le_pen')
  draft.count_children = Boolean(settings.count_children)
  draft.church_name = String(settings.church_name ?? '')
  draft.service_times = String(settings.service_times ?? '')
  draft.sms_template = String(settings.sms_template ?? '')
  draft.surname_split = (settings.surname_split ?? []).map((row) => ({ ...row }))
  return draft
}

function changes(draft: Draft, settings: EventInfo['settings']): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const key of NUMBER_FIELDS) {
    const value = Number(draft[key])
    if (draft[key] !== '' && Number.isFinite(value) && value !== settings[key]) out[key] = value
  }
  for (const key of ['close_rule', 'church_name', 'service_times', 'sms_template'] as const) {
    if (draft[key] !== settings[key]) out[key] = draft[key]
  }
  if (draft.count_children !== settings.count_children) out.count_children = draft.count_children
  const split = (draft.surname_split as SurnameRange[]).filter((r) => r.device_label.trim())
  if (JSON.stringify(split) !== JSON.stringify(settings.surname_split ?? [])) out.surname_split = split
  return out
}

export function Settings() {
  const query = useGet<{ event: EventInfo }>('/event')
  const [banner, setBanner] = useState<BannerMessage | null>(null)
  const [draft, setDraft] = useState<Draft | null>(null)
  const [needReason, setNeedReason] = useState<Record<string, unknown> | null>(null)
  const [phaseReason, setPhaseReason] = useState<{ title: string; body: Record<string, unknown> } | null>(
    null,
  )
  const send = useSend(setBanner)
  const event = query.data?.event
  useEffect(() => {
    if (event) {
      setDraft(toDraft(event.settings))
      void setMeta('event', event)
    }
  }, [event])

  const saveSettings = async (changed: Record<string, unknown>, reason?: string) => {
    try {
      await api('/event/settings', {
        method: 'PATCH',
        body: { settings: changed, ...(reason ? { reason } : {}) },
      })
      setBanner({ kind: 'done', title: copy.settings.saved })
      setNeedReason(null)
      void query.refetch()
    } catch (error) {
      if (error instanceof ApiFailure && error.code === 'locked_after_handout') setNeedReason(changed)
      else setBanner({ kind: 'warn', title: errorMessage(error) })
    }
  }

  const phase = (body: Record<string, unknown>) =>
    send.mutate({ path: '/event/phase', body, success: copy.settings.saved })

  return (
    <div className="stack">
      <h1>{copy.settings.title}</h1>
      <Banner message={banner} />
      <Loading query={query} />
      {event && draft ? (
        <>
          <section className="panel stack">
            <h2>{copy.settings.event}</h2>
            <p>
              <strong>{event.name}</strong>, {event.date}. {copy.settings.status[event.status]}.{' '}
              {event.locked ? copy.settings.locked : copy.settings.unlocked}
            </p>
            <Field label={copy.settings.phase}>
              <select value={event.phase} onChange={(e) => phase({ phase: Number(e.target.value) })}>
                {Object.entries(copy.settings.phases).map(([value, label]) => (
                  <option key={value} value={value}>
                    {value}. {label}
                  </option>
                ))}
              </select>
            </Field>
            <div className="row">
              {event.status === 'setup' ? (
                <button type="button" className="btn primary" onClick={() => phase({ status: 'live' })}>
                  {copy.settings.goLive}
                </button>
              ) : null}
              {!event.locked ? (
                <button type="button" className="btn" onClick={() => phase({ start_handout: true })}>
                  {copy.settings.startHandout}
                </button>
              ) : (
                <button
                  type="button"
                  className="btn"
                  onClick={() =>
                    setPhaseReason({ title: copy.settings.unlock, body: { unlock_handout: true } })
                  }
                >
                  {copy.settings.unlock}
                </button>
              )}
              {event.status === 'live' ? (
                <button type="button" className="btn" onClick={() => phase({ status: 'closed' })}>
                  {copy.settings.closeEvent}
                </button>
              ) : null}
              {event.status === 'closed' ? (
                <button
                  type="button"
                  className="btn"
                  onClick={() => setPhaseReason({ title: copy.settings.reopen, body: { status: 'live' } })}
                >
                  {copy.settings.reopen}
                </button>
              ) : null}
            </div>
          </section>
          <CutoffField draft={draft} setDraft={setDraft} />
          <section className="stack">
            <h2>{copy.settings.gate}</h2>
            <NumberField
              draft={draft}
              setDraft={setDraft}
              name="warn_minutes"
              label={copy.settings.warnMinutes}
            />
            <NumberField
              draft={draft}
              setDraft={setDraft}
              name="warn_floor"
              label={copy.settings.warnFloor}
            />
            <Field label={copy.settings.closeRule}>
              <select
                value={String(draft.close_rule)}
                onChange={(e) => setDraft({ ...draft, close_rule: e.target.value })}
              >
                {Object.entries(copy.settings.closeRules).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            </Field>
          </section>
          <section className="stack">
            <h2>{copy.settings.phonesAndInk}</h2>
            <NumberField
              draft={draft}
              setDraft={setDraft}
              name="idle_lock_minutes"
              label={copy.settings.idleLock}
            />
            <NumberField
              draft={draft}
              setDraft={setDraft}
              name="fingers_per_vial"
              label={copy.settings.fingers}
            />
            <NumberField draft={draft} setDraft={setDraft} name="desks" label={copy.admin.inkDesks} />
            <NumberField
              draft={draft}
              setDraft={setDraft}
              name="expected_guest_ratio"
              label={copy.settings.guestRatio}
            />
            <label className="check">
              <input
                type="checkbox"
                checked={Boolean(draft.count_children)}
                onChange={(e) => setDraft({ ...draft, count_children: e.target.checked })}
              />
              <span>{copy.settings.countChildren}</span>
            </label>
          </section>
          <SplitEditor draft={draft} setDraft={setDraft} />
          <section className="stack">
            <h2>{copy.settings.texts}</h2>
            <TextField
              label={copy.settings.churchName}
              value={String(draft.church_name)}
              onChange={(e) => setDraft({ ...draft, church_name: e.target.value })}
            />
            <TextField
              label={copy.settings.serviceTimes}
              value={String(draft.service_times)}
              onChange={(e) => setDraft({ ...draft, service_times: e.target.value })}
            />
            <Field label={copy.settings.template} hint={copy.settings.templateHint}>
              <textarea
                rows={4}
                value={String(draft.sms_template)}
                onChange={(e) => setDraft({ ...draft, sms_template: e.target.value })}
              />
            </Field>
          </section>
          <div className="action-bar">
            <div className="inner">
              <button
                type="button"
                className="btn primary block"
                onClick={() => {
                  const changed = changes(draft, event.settings)
                  if (Object.keys(changed).length) void saveSettings(changed)
                }}
              >
                {copy.common.save}
              </button>
            </div>
          </div>
        </>
      ) : null}
      {needReason ? (
        <ReasonSheet
          title={copy.settings.reasonForLocked}
          onClose={() => setNeedReason(null)}
          onConfirm={(reason) => void saveSettings(needReason, reason)}
        />
      ) : null}
      {phaseReason ? (
        <ReasonSheet
          title={phaseReason.title}
          onClose={() => setPhaseReason(null)}
          onConfirm={(reason) => {
            phase({ ...phaseReason.body, reason })
            setPhaseReason(null)
          }}
        />
      ) : null}
    </div>
  )
}

function NumberField({
  draft,
  setDraft,
  name,
  label,
  hint,
}: {
  draft: Draft
  setDraft: (d: Draft) => void
  name: (typeof NUMBER_FIELDS)[number]
  label: string
  hint?: string
}) {
  return (
    <TextField
      label={label}
      hint={hint}
      inputMode="decimal"
      value={String(draft[name] ?? '')}
      onChange={(e) => setDraft({ ...draft, [name]: e.target.value.replace(/[^\d.]/g, '') })}
    />
  )
}

function CutoffField({ draft, setDraft }: { draft: Draft; setDraft: (d: Draft) => void }) {
  const cutoff = Number(draft.large_cutoff) || 0
  const [debounced, setDebounced] = useState(cutoff)
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(cutoff), 300)
    return () => clearTimeout(timer)
  }, [cutoff])
  const preview = useGet<Preview>(
    `/event/preview?cutoff=${debounced >= 2 && debounced <= 30 ? debounced : 6}`,
  )
  const data = preview.data
  return (
    <section className="panel stack">
      <NumberField
        draft={draft}
        setDraft={setDraft}
        name="large_cutoff"
        label={copy.settings.cutoff}
        hint={copy.settings.cutoffHint}
      />
      {data ? (
        <>
          <p className="big-number">{copy.settings.preview(data.standard, data.large)}</p>
          <p>
            {!data.stock_entered
              ? copy.settings.noStockYet
              : data.all_covered
                ? copy.settings.covered
                : copy.settings.notCovered}
          </p>
          {data.stock_entered ? <p className="muted">{copy.settings.guestPacks(data.guest_packs)}</p> : null}
        </>
      ) : null}
    </section>
  )
}

function SplitEditor({ draft, setDraft }: { draft: Draft; setDraft: (d: Draft) => void }) {
  const rows = draft.surname_split as SurnameRange[]
  const update = (index: number, patch: Partial<SurnameRange>) =>
    setDraft({ ...draft, surname_split: rows.map((row, i) => (i === index ? { ...row, ...patch } : row)) })
  return (
    <section className="stack">
      <h2>{copy.settings.split}</h2>
      {rows.map((row, index) => (
        <div key={index} className="row">
          <input
            className="grow"
            aria-label={copy.settings.splitDevice}
            placeholder={copy.settings.splitDevice}
            value={row.device_label}
            onChange={(e) => update(index, { device_label: e.target.value })}
          />
          <input
            style={{ width: 70 }}
            aria-label={copy.settings.splitFrom}
            maxLength={1}
            value={row.from}
            onChange={(e) => update(index, { from: e.target.value.toUpperCase() })}
          />
          <input
            style={{ width: 70 }}
            aria-label={copy.settings.splitTo}
            maxLength={1}
            value={row.to}
            onChange={(e) => update(index, { to: e.target.value.toUpperCase() })}
          />
          <button
            type="button"
            className="btn small quiet"
            onClick={() => setDraft({ ...draft, surname_split: rows.filter((_, i) => i !== index) })}
          >
            {copy.common.remove}
          </button>
        </div>
      ))}
      <button
        type="button"
        className="btn"
        onClick={() =>
          setDraft({
            ...draft,
            surname_split: [...rows, { device_label: `Lorry ${rows.length + 1}`, from: 'A', to: 'Z' }],
          })
        }
      >
        {copy.settings.addSplit}
      </button>
    </section>
  )
}
