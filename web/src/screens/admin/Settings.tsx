import { useEffect, useState, type ReactNode } from 'react'
import { copy } from '../../copy/en-GB'
import { api, ApiFailure } from '../../data/api'
import { setMeta } from '../../data/db'
import type { EventInfo, SurnameRange } from '../../data/types'
import { number } from '../../lib/format'
import { Field, Segmented, Setting, Stepper, TextField, Toggle } from '../../ui/Field'
import { Icon, type IconName } from '../../ui/Icon'
import { ActionBar, Card, PageHeader, Stat } from '../../ui/Layout'
import { Banner, type BannerMessage } from '../../ui/Status'
import { ConfirmSheet, errorMessage, Loading, ReasonSheet, useGet, useSend } from './common'

interface Preview {
  standard: number
  large: number
  stock_entered: boolean
  all_covered: boolean
  guest_packs: number
}

type Draft = Record<string, string | boolean | SurnameRange[]>

/** Number settings with the same limits the server enforces (api/apps/core/settings_schema.py). */
const NUMBERS = {
  large_cutoff: { min: 2, max: 30, step: 1 },
  warn_minutes: { min: 1, max: 120, step: 1 },
  warn_floor: { min: 0, max: 1000, step: 5 },
  idle_lock_minutes: { min: 1, max: 120, step: 1 },
  fingers_per_vial: { min: 50, max: 5000, step: 50 },
  desks: { min: 1, max: 50, step: 1 },
  expected_guest_ratio: { min: 0, max: 20, step: 0.1 },
  name_match_threshold: { min: 70, max: 100, step: 1 },
  guest_retention_days: { min: 1, max: 365, step: 1 },
} as const

type NumberKey = keyof typeof NUMBERS
const NUMBER_KEYS = Object.keys(NUMBERS) as NumberKey[]
const TEXT_KEYS = ['close_rule', 'church_name', 'service_times', 'sms_template'] as const

function toDraft(settings: EventInfo['settings']): Draft {
  const draft: Draft = {}
  for (const key of NUMBER_KEYS) draft[key] = String(settings[key] ?? '')
  for (const key of TEXT_KEYS) draft[key] = String(settings[key] ?? '')
  draft.close_rule = String(settings.close_rule ?? 'packs_le_pen')
  draft.count_children = Boolean(settings.count_children)
  draft.ink_vials_used =
    settings.ink_vials_used === null || settings.ink_vials_used === undefined
      ? ''
      : String(settings.ink_vials_used)
  draft.surname_split = (settings.surname_split ?? []).map((row) => ({ ...row }))
  return draft
}

function changes(draft: Draft, settings: EventInfo['settings']): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const key of NUMBER_KEYS) {
    const value = Number(draft[key])
    if (draft[key] !== '' && Number.isFinite(value) && value !== settings[key]) out[key] = value
  }
  for (const key of TEXT_KEYS) {
    if (draft[key] !== String(settings[key] ?? '')) out[key] = draft[key]
  }
  if (draft.count_children !== Boolean(settings.count_children)) out.count_children = draft.count_children
  const used = draft.ink_vials_used === '' ? null : Number(draft.ink_vials_used)
  if (used !== (settings.ink_vials_used ?? null)) out.ink_vials_used = used
  const split = (draft.surname_split as SurnameRange[]).filter((r) => r.device_label.trim())
  if (JSON.stringify(split) !== JSON.stringify(settings.surname_split ?? [])) out.surname_split = split
  return out
}

type Pending =
  | { kind: 'confirm'; title: string; body: ReactNode; label: string; icon: IconName; run: () => void }
  | {
      kind: 'reason'
      title: string
      body?: ReactNode
      label: string
      icon: IconName
      run: (reason: string) => void
    }

export function Settings() {
  const query = useGet<{ event: EventInfo }>('/event')
  const [banner, setBanner] = useState<BannerMessage | null>(null)
  const [draft, setDraft] = useState<Draft | null>(null)
  const [needReason, setNeedReason] = useState<Record<string, unknown> | null>(null)
  const [pending, setPending] = useState<Pending | null>(null)
  const send = useSend((message) => {
    setBanner(message)
    window.scrollTo({ top: 0, behavior: 'smooth' })
  })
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

  const changed = event && draft ? changes(draft, event.settings) : {}
  const changedCount = Object.keys(changed).length

  return (
    <div>
      <PageHeader title={copy.settings.title} sub={copy.settings.sub} />
      <div className="stack loose">
        <Banner message={banner} />
        <Loading query={query} height={160} count={3} />
        {event && draft ? (
          <>
            <RunTheDay event={event} phase={phase} setPending={setPending} send={send.mutate} />
            <PracticeCard event={event} send={send.mutate} />
            <CutoffCard draft={draft} setDraft={setDraft} locked={event.locked} />
            <Card title={copy.settings.gate} hint={copy.settings.gateHint}>
              <Setting title={copy.settings.warnMinutes} hint={copy.settings.warnMinutesHint}>
                <NumberSetting
                  draft={draft}
                  setDraft={setDraft}
                  name="warn_minutes"
                  label={copy.settings.warnMinutes}
                />
              </Setting>
              <Setting title={copy.settings.warnFloor} hint={copy.settings.warnFloorHint}>
                <NumberSetting
                  draft={draft}
                  setDraft={setDraft}
                  name="warn_floor"
                  label={copy.settings.warnFloor}
                />
              </Setting>
              <Setting title={copy.settings.closeRule} hint={copy.settings.closeRuleHint} wide>
                <Segmented
                  label={copy.settings.closeRule}
                  value={String(draft.close_rule)}
                  onChange={(value) => setDraft({ ...draft, close_rule: value })}
                  options={Object.entries(copy.settings.closeRules).map(([value, label]) => ({
                    value,
                    label,
                  }))}
                />
              </Setting>
            </Card>
            <Card title={copy.settings.phonesTitle} hint={copy.settings.phonesHint}>
              <Setting title={copy.settings.idleLock} hint={copy.settings.idleLockHint}>
                <NumberSetting
                  draft={draft}
                  setDraft={setDraft}
                  name="idle_lock_minutes"
                  label={copy.settings.idleLock}
                />
              </Setting>
              <Setting title={copy.settings.nameMatch} hint={copy.settings.nameMatchHint}>
                <NumberSetting
                  draft={draft}
                  setDraft={setDraft}
                  name="name_match_threshold"
                  label={copy.settings.nameMatch}
                />
              </Setting>
            </Card>
            <Card title={copy.settings.inkTitle} hint={copy.admin.inkFormula}>
              <Setting title={copy.settings.fingers} hint={copy.settings.fingersHint}>
                <NumberSetting
                  draft={draft}
                  setDraft={setDraft}
                  name="fingers_per_vial"
                  label={copy.settings.fingers}
                />
              </Setting>
              <Setting title={copy.admin.inkDesks} hint={copy.settings.desksHint}>
                <NumberSetting draft={draft} setDraft={setDraft} name="desks" label={copy.admin.inkDesks} />
              </Setting>
              <Setting title={copy.settings.countChildren} hint={copy.settings.countChildrenHint}>
                <Toggle
                  label={copy.settings.countChildren}
                  checked={Boolean(draft.count_children)}
                  onChange={(next) => setDraft({ ...draft, count_children: next })}
                />
              </Setting>
              <Setting title={copy.settings.inkUsed} hint={copy.settings.inkUsedHint}>
                <input
                  className="num"
                  inputMode="numeric"
                  aria-label={copy.settings.inkUsed}
                  value={String(draft.ink_vials_used)}
                  onChange={(e) => setDraft({ ...draft, ink_vials_used: e.target.value.replace(/\D/g, '') })}
                />
              </Setting>
            </Card>
            <Card title={copy.settings.guestsTitle}>
              <Setting title={copy.settings.guestRatio} hint={copy.settings.guestRatioHint}>
                <NumberSetting
                  draft={draft}
                  setDraft={setDraft}
                  name="expected_guest_ratio"
                  label={copy.settings.guestRatio}
                />
              </Setting>
              <Setting title={copy.settings.retention} hint={copy.settings.retentionHint}>
                <NumberSetting
                  draft={draft}
                  setDraft={setDraft}
                  name="guest_retention_days"
                  label={copy.settings.retention}
                />
              </Setting>
            </Card>
            <SplitEditor draft={draft} setDraft={setDraft} />
            <TextsCard draft={draft} setDraft={setDraft} eventName={event.name} />
            {changedCount ? (
              <ActionBar className="save-bar">
                <p className="bar-note">{copy.common.unsaved(changedCount)}</p>
                <button
                  type="button"
                  className="btn quiet small"
                  onClick={() => setDraft(toDraft(event.settings))}
                >
                  {copy.common.discard}
                </button>
                <button type="button" className="btn primary" onClick={() => void saveSettings(changed)}>
                  <Icon name="tick" />
                  {copy.common.save}
                </button>
              </ActionBar>
            ) : null}
          </>
        ) : null}
      </div>
      {needReason ? (
        <ReasonSheet
          title={copy.settings.reasonForLocked}
          onClose={() => setNeedReason(null)}
          onConfirm={(reason) => void saveSettings(needReason, reason)}
        />
      ) : null}
      {pending?.kind === 'confirm' ? (
        <ConfirmSheet
          title={pending.title}
          body={pending.body}
          confirmLabel={pending.label}
          confirmIcon={pending.icon}
          onClose={() => setPending(null)}
          onConfirm={() => {
            pending.run()
            setPending(null)
          }}
        />
      ) : null}
      {pending?.kind === 'reason' ? (
        <ReasonSheet
          title={pending.title}
          body={pending.body}
          confirmLabel={pending.label}
          confirmIcon={pending.icon}
          onClose={() => setPending(null)}
          onConfirm={(reason) => {
            pending.run(reason)
            setPending(null)
          }}
        />
      ) : null}
    </div>
  )
}

/** Status, the seven phases, and the big switches of the day: each one confirmed, each one logged. */
function RunTheDay({
  event,
  phase,
  setPending,
  send,
}: {
  event: EventInfo
  phase: (body: Record<string, unknown>) => void
  setPending: (pending: Pending) => void
  send: (args: { path: string; body: Record<string, unknown>; success: string }) => void
}) {
  const controls: Array<{
    key: string
    icon: IconName
    title: string
    hint: string
    tone?: 'primary' | 'caution'
    onClick: () => void
  }> = []
  if (event.status === 'setup') {
    controls.push({
      key: 'live',
      icon: 'play',
      title: copy.settings.goLive,
      hint: copy.settings.goLiveHint,
      tone: 'primary',
      onClick: () =>
        setPending({
          kind: 'confirm',
          title: copy.settings.goLive,
          body: <p>{copy.settings.goLiveHint}</p>,
          label: copy.settings.goLive,
          icon: 'play',
          run: () => phase({ status: 'live' }),
        }),
    })
  }
  if (!event.locked) {
    controls.push({
      key: 'handout',
      icon: 'lock',
      title: copy.settings.startHandoutTitle,
      hint: copy.settings.startHandoutHint,
      tone: event.status === 'live' ? 'primary' : undefined,
      onClick: () =>
        setPending({
          kind: 'confirm',
          title: copy.settings.startHandoutTitle,
          body: <p>{copy.settings.startHandoutConfirm}</p>,
          label: copy.settings.startHandoutTitle,
          icon: 'lock',
          run: () => phase({ start_handout: true }),
        }),
    })
  } else {
    controls.push({
      key: 'unlock',
      icon: 'unlock',
      title: copy.settings.unlock,
      hint: copy.settings.unlockHint,
      tone: 'caution',
      onClick: () =>
        setPending({
          kind: 'reason',
          title: copy.settings.unlock,
          label: copy.settings.unlock,
          icon: 'unlock',
          run: (reason) => phase({ unlock_handout: true, reason }),
        }),
    })
  }
  if (!event.gate_closed_at) {
    controls.push({
      key: 'gate-close',
      icon: 'gate',
      title: copy.gate.closeGate,
      hint: copy.settings.closeGateHint,
      onClick: () =>
        setPending({
          kind: 'confirm',
          title: copy.gate.closeGate,
          body: <p>{copy.gate.closeConfirm}</p>,
          label: copy.gate.closeGate,
          icon: 'lock',
          run: () => send({ path: '/gate/close', body: {}, success: copy.gate.closedNow }),
        }),
    })
  } else {
    controls.push({
      key: 'gate-reopen',
      icon: 'gate',
      title: copy.settings.reopenGate,
      hint: copy.settings.reopenGateHint,
      tone: 'caution',
      onClick: () =>
        setPending({
          kind: 'reason',
          title: copy.settings.reopenGate,
          label: copy.settings.reopenGate,
          icon: 'gate',
          run: (reason) =>
            send({ path: '/gate/reopen', body: { reason }, success: copy.settings.gateReopened }),
        }),
    })
  }
  if (event.status === 'live') {
    controls.push({
      key: 'close',
      icon: 'power',
      title: copy.settings.closeEvent,
      hint: copy.settings.closeEventHint,
      tone: 'caution',
      onClick: () =>
        setPending({
          kind: 'confirm',
          title: copy.settings.closeEvent,
          body: (
            <>
              <Banner message={{ kind: 'warn', title: copy.settings.closeEventWarn }} />
              <p>{copy.settings.closeEventReports}</p>
            </>
          ),
          label: copy.settings.closeEvent,
          icon: 'power',
          run: () => phase({ status: 'closed' }),
        }),
    })
  }
  if (event.status === 'closed') {
    controls.push({
      key: 'reopen',
      icon: 'play',
      title: copy.settings.reopen,
      hint: copy.settings.reopenHint,
      tone: 'caution',
      onClick: () =>
        setPending({
          kind: 'reason',
          title: copy.settings.reopen,
          label: copy.settings.reopen,
          icon: 'play',
          run: (reason) => phase({ status: 'live', reason }),
        }),
    })
  }
  const statusIcon: IconName =
    event.status === 'live' ? 'play' : event.status === 'closed' ? 'power' : 'sliders'
  return (
    <Card title={copy.settings.runTitle} hint={copy.settings.runHint}>
      <div className="chips" style={{ marginBottom: 16 }}>
        <span className="chip">
          <Icon name="calendar" />
          {event.name}, {event.date}
        </span>
        <span className="chip">
          <Icon name={statusIcon} />
          {copy.settings.status[event.status]}
        </span>
        <span className="chip">
          <Icon name={event.locked ? 'lock' : 'unlock'} />
          {event.locked ? copy.settings.locked : copy.settings.unlocked}
        </span>
        <span className="chip">
          <Icon name="gate" />
          {event.gate_closed_at ? copy.gate.closed : copy.gate.open}
        </span>
      </div>
      <div className="eyebrow" style={{ marginBottom: 8 }}>
        {copy.settings.phase}
      </div>
      <ol className="phases">
        {Object.entries(copy.settings.phases).map(([value, label]) => {
          const n = Number(value)
          const state = n < event.phase ? 'done' : n === event.phase ? 'current' : ''
          return (
            <li key={value} className={state}>
              <button
                type="button"
                aria-current={n === event.phase ? 'step' : undefined}
                aria-label={copy.settings.phaseButton(n, label)}
                onClick={() => {
                  if (n !== event.phase) phase({ phase: n })
                }}
              >
                <span className="n">{n < event.phase ? <Icon name="tick" /> : n}</span>
                <span className="t">{label}</span>
              </button>
            </li>
          )
        })}
      </ol>
      <div className="control-grid" style={{ marginTop: 18 }}>
        {controls.map((control) => (
          <button
            key={control.key}
            type="button"
            className={`control${control.tone ? ` ${control.tone}` : ''}`}
            onClick={control.onClick}
          >
            <span className="ico" aria-hidden="true">
              <Icon name={control.icon} />
            </span>
            <span>
              <strong>{control.title}</strong>
              <small>{control.hint}</small>
            </span>
          </button>
        ))}
      </div>
    </Card>
  )
}

function NumberSetting({
  draft,
  setDraft,
  name,
  label,
}: {
  draft: Draft
  setDraft: (d: Draft) => void
  name: NumberKey
  label: string
}) {
  const limits = NUMBERS[name]
  return (
    <Stepper
      label={label}
      value={String(draft[name] ?? '')}
      onChange={(value) => setDraft({ ...draft, [name]: value })}
      min={limits.min}
      max={limits.max}
      step={limits.step}
    />
  )
}

function CutoffCard({
  draft,
  setDraft,
  locked,
}: {
  draft: Draft
  setDraft: (d: Draft) => void
  locked: boolean
}) {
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
    <Card title={copy.settings.basketTitle} hint={locked ? copy.settings.reasonForLocked : undefined}>
      <Setting title={copy.settings.cutoff} hint={copy.settings.cutoffHint}>
        <NumberSetting draft={draft} setDraft={setDraft} name="large_cutoff" label={copy.settings.cutoff} />
      </Setting>
      {data ? (
        <div className="stack" style={{ marginTop: 4 }}>
          <div className="stats">
            <Stat label={copy.settings.standardBaskets} icon="handout" value={number(data.standard)} />
            <Stat label={copy.settings.largeBaskets} icon="handout" value={number(data.large)} />
          </div>
          <Banner
            message={
              !data.stock_entered
                ? { kind: 'neutral', title: copy.settings.noStockYet }
                : data.all_covered
                  ? {
                      kind: 'done',
                      title: copy.settings.covered,
                      body: copy.settings.guestPacks(data.guest_packs),
                    }
                  : { kind: 'warn', title: copy.settings.notCovered }
            }
          />
        </div>
      ) : null}
    </Card>
  )
}

function SplitEditor({ draft, setDraft }: { draft: Draft; setDraft: (d: Draft) => void }) {
  const rows = draft.surname_split as SurnameRange[]
  const update = (index: number, patch: Partial<SurnameRange>) =>
    setDraft({ ...draft, surname_split: rows.map((row, i) => (i === index ? { ...row, ...patch } : row)) })
  return (
    <Card title={copy.settings.split} hint={copy.settings.splitHint}>
      <div className="stack">
        {rows.length === 0 ? <p className="muted">{copy.settings.splitEmpty}</p> : null}
        {rows.map((row, index) => (
          <div key={index} className="row nowrap">
            <input
              className="grow"
              aria-label={copy.settings.splitDevice}
              placeholder={copy.settings.splitDevice}
              value={row.device_label}
              onChange={(e) => update(index, { device_label: e.target.value })}
            />
            <input
              style={{ width: 64, textAlign: 'center', fontWeight: 700 }}
              aria-label={copy.settings.splitFrom}
              maxLength={1}
              value={row.from}
              onChange={(e) => update(index, { from: e.target.value.toUpperCase() })}
            />
            <span className="muted" aria-hidden="true">
              {copy.settings.splitTo.toLowerCase()}
            </span>
            <input
              style={{ width: 64, textAlign: 'center', fontWeight: 700 }}
              aria-label={copy.settings.splitTo}
              maxLength={1}
              value={row.to}
              onChange={(e) => update(index, { to: e.target.value.toUpperCase() })}
            />
            <button
              type="button"
              className="icon-button"
              aria-label={copy.settings.removeSplit(row.device_label)}
              onClick={() => setDraft({ ...draft, surname_split: rows.filter((_, i) => i !== index) })}
            >
              <Icon name="trash" />
            </button>
          </div>
        ))}
        <button
          type="button"
          className="btn dashed block"
          onClick={() =>
            setDraft({
              ...draft,
              surname_split: [...rows, { device_label: `Lorry ${rows.length + 1}`, from: 'A', to: 'Z' }],
            })
          }
        >
          <Icon name="plus" />
          {copy.settings.addSplit}
        </button>
      </div>
    </Card>
  )
}

function TextsCard({
  draft,
  setDraft,
  eventName,
}: {
  draft: Draft
  setDraft: (d: Draft) => void
  eventName: string
}) {
  const message = String(draft.sms_template)
    .split('{event}')
    .join(eventName)
    .split('{church}')
    .join(String(draft.church_name))
    .split('{service_times}')
    .join(String(draft.service_times))
  return (
    <Card title={copy.settings.texts} hint={copy.texts.hint}>
      <div className="stack">
        <TextField
          label={copy.settings.churchName}
          value={String(draft.church_name)}
          maxLength={80}
          onChange={(e) => setDraft({ ...draft, church_name: e.target.value })}
        />
        <TextField
          label={copy.settings.serviceTimes}
          value={String(draft.service_times)}
          maxLength={120}
          onChange={(e) => setDraft({ ...draft, service_times: e.target.value })}
        />
        <Field label={copy.settings.template} hint={copy.settings.templateHint}>
          <textarea
            rows={4}
            value={String(draft.sms_template)}
            onChange={(e) => setDraft({ ...draft, sms_template: e.target.value })}
          />
        </Field>
        <div>
          <div className="eyebrow" style={{ marginBottom: 8 }}>
            {copy.settings.previewTitle}
          </div>
          <div className="sms-preview">{message}</div>
          <p className="muted small mt-s">{copy.settings.chars(message.length)}</p>
        </div>
      </div>
    </Card>
  )
}

type PracticeAsk = 'start' | 'stop' | 'wipe' | null

/** Practice mode (D66): train on made-up families, kept apart from the real day. */
function PracticeCard({
  event,
  send,
}: {
  event: EventInfo
  send: (options: { path: string; body?: Record<string, unknown>; success?: string }) => void
}) {
  const [ask, setAsk] = useState<PracticeAsk>(null)
  const on = Boolean(event.practice)
  return (
    <Card title={copy.practice.title} hint={copy.practice.hint}>
      <p className="muted">{on ? copy.practice.on : copy.practice.off}</p>
      <ActionBar>
        {on ? (
          <>
            <button
              type="button"
              className="button"
              onClick={() =>
                send({
                  path: '/practice/load',
                  body: { households: 40, guests: 20 },
                  success: copy.practice.loaded(40),
                })
              }
            >
              <Icon name="plus" />
              {copy.practice.load}
            </button>
            <button type="button" className="button secondary" onClick={() => setAsk('stop')}>
              {copy.practice.stop}
            </button>
          </>
        ) : (
          <button type="button" className="button" onClick={() => setAsk('start')}>
            {copy.practice.start}
          </button>
        )}
        <button type="button" className="button secondary" onClick={() => setAsk('wipe')}>
          <Icon name="trash" />
          {copy.practice.wipe}
        </button>
      </ActionBar>
      <p className="hint">{on ? copy.practice.loadHint : copy.practice.startHint}</p>
      {ask === 'start' || ask === 'stop' ? (
        <ConfirmSheet
          title={ask === 'start' ? copy.practice.start : copy.practice.stop}
          body={ask === 'start' ? copy.practice.startConfirm : copy.practice.stopConfirm}
          confirmLabel={ask === 'start' ? copy.practice.start : copy.practice.stop}
          onConfirm={() => {
            send({
              path: '/event/practice',
              body: { on: ask === 'start' },
              success: ask === 'start' ? copy.practice.started : copy.practice.stopped,
            })
            setAsk(null)
          }}
          onClose={() => setAsk(null)}
        />
      ) : null}
      {ask === 'wipe' ? (
        <ReasonSheet
          title={copy.practice.wipe}
          body={copy.practice.wipeHint}
          confirmLabel={copy.practice.wipe}
          confirmIcon="trash"
          onConfirm={(reason) => {
            send({ path: '/practice/wipe', body: { reason }, success: copy.practice.wiped })
            setAsk(null)
          }}
          onClose={() => setAsk(null)}
        />
      ) : null}
    </Card>
  )
}
