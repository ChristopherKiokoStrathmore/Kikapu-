import { useState, type ReactNode } from 'react'
import { Link, NavLink } from 'react-router'
import { copy } from '../copy/en-GB'
import { db } from '../data/db'
import { useLive, useMeta, useNow, useStore, useWaitingCount } from '../data/hooks'
import { dismiss } from '../data/outbox'
import { authStore, lockNow, signOut } from '../data/session'
import { PinForm } from '../screens/ChoosePin'
import { syncStore } from '../data/sync'
import type { EventInfo, Staff } from '../data/types'
import { updateStore } from '../data/update'
import { APP_VERSION, SHOW_AGE_MS } from '../lib/config'
import { BasketMark, Icon, type IconName } from './Icon'
import { Initials, initialsOf } from './Layout'
import { Sheet } from './Sheet'
import { Banner } from './Status'

interface NavItem {
  to: string
  label: string
  icon: IconName
  end?: boolean
  badge?: number
}

interface NavGroup {
  title: string
  items: NavItem[]
}

/** The screens a role can open. Station staff get one or two tabs; the administrator gets grouped navigation. */
export function navFor(staff: Staff, openFlags = 0): NavGroup[] {
  const review: NavItem = {
    to: '/review',
    label: copy.nav.review,
    icon: 'shield',
    ...(openFlags ? { badge: openFlags } : {}),
  }
  const desk: NavItem = { to: '/desk', label: copy.nav.desk, icon: 'userPlus' }
  const lorry: NavItem = { to: '/lorry', label: copy.nav.lorry, icon: 'handout' }
  const gate: NavItem = { to: '/gate', label: copy.nav.gate, icon: 'gate' }
  if (staff.role !== 'admin' && staff.role !== 'developer') {
    const own = staff.role === 'desk' ? desk : staff.role === 'lorry' ? lorry : gate
    return [{ title: copy.nav.screens, items: staff.is_named_deacon ? [own, review] : [own] }]
  }
  return [
    {
      title: copy.nav.groups.today,
      items: [
        { to: '/admin', label: copy.nav.board, icon: 'board', end: true },
        review,
        { to: '/admin/conflicts', label: copy.nav.conflicts, icon: 'alert' },
      ],
    },
    {
      title: copy.nav.groups.stations,
      items: [desk, lorry, gate, { to: '/admin/paper', label: copy.nav.paper, icon: 'clipboard' }],
    },
    {
      title: copy.nav.groups.setup,
      items: [
        { to: '/admin/settings', label: copy.nav.settings, icon: 'sliders' },
        { to: '/admin/stock', label: copy.nav.stock, icon: 'boxes' },
        { to: '/admin/staff', label: copy.nav.staff, icon: 'users' },
        { to: '/admin/phones', label: copy.nav.phones, icon: 'phone' },
      ],
    },
    {
      title: copy.nav.groups.after,
      items: [
        { to: '/admin/reports', label: copy.nav.reports, icon: 'chart' },
        { to: '/admin/texts', label: copy.nav.texts, icon: 'message' },
        { to: '/admin/audit', label: copy.nav.audit, icon: 'history' },
      ],
    },
    ...(staff.role === 'developer'
      ? [
          {
            title: copy.nav.groups.developer,
            items: [{ to: '/admin/system', label: copy.nav.system, icon: 'key' as const }],
          },
        ]
      : []),
  ]
}

function NavGroups({ groups, onPick }: { groups: NavGroup[]; onPick?: () => void }) {
  return (
    <>
      {groups.map((group) => (
        <div key={group.title} className="nav-group">
          <h4>{group.title}</h4>
          {group.items.map((item) => (
            <NavLink key={item.to} to={item.to} end={item.end ?? false} className="nav-link" onClick={onPick}>
              <Icon name={item.icon} />
              <span>{item.label}</span>
              {item.badge ? <span className="badge">{item.badge}</span> : null}
            </NavLink>
          ))}
        </div>
      ))}
    </>
  )
}

export function Shell({ children, wide = false }: { children: ReactNode; wide?: boolean }) {
  const { session } = useStore(authStore)
  const event = useMeta<EventInfo | null>('event', null)
  const openFlags = useLive(() => db.flags.where('status').equals('open').count(), [], 0)
  const [account, setAccount] = useState(false)
  const [drawer, setDrawer] = useState(false)
  if (!session) return null
  const { staff, device } = session
  const admin = staff.role === 'admin' || staff.role === 'developer'
  const groups = navFor(staff, staff.is_named_deacon || admin ? openFlags : 0)
  const tabs = groups[0]?.items ?? []
  return (
    <div className={`app${admin ? ' has-sidebar' : ''}`}>
      {admin ? (
        <aside className="sidebar" aria-label={copy.nav.screens}>
          <Link to="/" className="brand">
            <BasketMark />
            <span>{copy.app.name}</span>
          </Link>
          <nav aria-label={copy.nav.screens}>
            <NavGroups groups={groups} />
          </nav>
          <div className="sidebar-foot">
            {event ? <div>{event.name}</div> : null}
            <div>{copy.login.version(APP_VERSION)}</div>
          </div>
        </aside>
      ) : null}
      <div className="app-main">
        <header className="appbar">
          <div className="appbar-row">
            {admin ? (
              <button
                type="button"
                className="icon-button menu-button"
                aria-label={copy.nav.menu}
                onClick={() => setDrawer(true)}
              >
                <Icon name="menu" />
              </button>
            ) : null}
            <Link to="/" className="brand" aria-label={copy.app.name}>
              <BasketMark />
              <span>{copy.app.name}</span>
            </Link>
            {admin && event ? <span className="page-title-bar">{event.name}</span> : null}
            <span className="spacer" />
            <ConnectionPill />
            <button
              type="button"
              className="account"
              onClick={() => setAccount(true)}
              aria-label={copy.nav.account(staff.name, device.label, copy.roles[staff.role])}
            >
              <span className="who">
                <strong>{staff.name}</strong>
                <span>
                  {device.label}, {copy.roles[staff.role]}
                </span>
              </span>
              <span className="label-only">{device.label}</span>
              <span className="avatar" aria-hidden="true">
                {initialsOf(staff.name)}
              </span>
            </button>
          </div>
          {!admin && tabs.length > 1 ? (
            <nav className="tabs" aria-label={copy.nav.screens}>
              {tabs.map((tab) => (
                <NavLink key={tab.to} to={tab.to} end={tab.end ?? false}>
                  <Icon name={tab.icon} />
                  {tab.label}
                  {tab.badge ? <span className="badge">{tab.badge}</span> : null}
                </NavLink>
              ))}
            </nav>
          ) : null}
        </header>
        <SyncBar />
        {event?.practice ? (
          <div className="practice-band" role="status">
            <Icon name="sparkle" />
            <span>
              <strong>{copy.practice.band}</strong> {copy.practice.bandHint}
            </span>
          </div>
        ) : null}
        {staff.role === 'developer' ? (
          <div className="notices">
            <div className="banner info" role="note">
              <span className="ico" aria-hidden="true">
                <Icon name="key" />
              </span>
              <div className="grow">
                <p>{copy.system.readOnly}</p>
                <p className="sub">{copy.system.readOnlyHint}</p>
              </div>
            </div>
          </div>
        ) : null}
        <main className={`page${wide ? ' wide' : ''}`}>{children}</main>
      </div>
      {drawer ? (
        <Sheet title={copy.nav.screens} onClose={() => setDrawer(false)}>
          <nav aria-label={copy.nav.screens}>
            <NavGroups groups={groups} onPick={() => setDrawer(false)} />
          </nav>
        </Sheet>
      ) : null}
      {account ? <AccountSheet event={event} onClose={() => setAccount(false)} /> : null}
    </div>
  )
}

function ConnectionPill() {
  const { online } = useStore(syncStore)
  return online ? (
    <span className="pill">
      <Icon name="tick" />
      <span>{copy.sync.online}</span>
    </span>
  ) : (
    <span className="pill offline">
      <Icon name="cloudOff" />
      <span>{copy.sync.offline}</span>
    </span>
  )
}

function AccountSheet({ event, onClose }: { event: EventInfo | null; onClose: () => void }) {
  const { session } = useStore(authStore)
  const waiting = useWaitingCount()
  const [confirming, setConfirming] = useState(false)
  const [changing, setChanging] = useState(false)
  if (!session) return null
  if (changing) {
    return (
      <Sheet title={copy.pin.changeTitle} onClose={onClose}>
        <PinForm askCurrent submitLabel={copy.pin.save} onDone={onClose} />
      </Sheet>
    )
  }
  return (
    <Sheet title={copy.nav.accountTitle} onClose={onClose}>
      <div className="row nowrap">
        <Initials name={session.staff.name} />
        <div className="grow">
          <div className="strong">{session.staff.name}</div>
          <div className="muted small">
            {session.device.label}, {copy.roles[session.staff.role]}
            {event ? `. ${event.name}` : ''}
          </div>
        </div>
      </div>
      <div className="actions">
        <button
          type="button"
          className="btn primary block"
          onClick={() => {
            void lockNow()
            onClose()
          }}
        >
          <Icon name="lock" />
          {copy.common.lock}
        </button>
        <button type="button" className="btn block" onClick={() => setChanging(true)}>
          <Icon name="key" />
          {copy.pin.changeTitle}
        </button>
        {confirming || waiting === 0 ? (
          <button
            type="button"
            className="btn block"
            onClick={() => {
              void signOut()
              onClose()
            }}
          >
            <Icon name="logout" />
            {copy.common.signOut}
          </button>
        ) : (
          <>
            <Banner
              message={{ kind: 'warn', title: copy.sync.waiting(waiting), body: copy.login.signedOut }}
            />
            <button type="button" className="btn block" onClick={() => setConfirming(true)}>
              <Icon name="logout" />
              {copy.common.signOut}
            </button>
          </>
        )}
      </div>
      <p className="muted small" style={{ marginTop: 14, textAlign: 'center' }}>
        {copy.login.version(APP_VERSION)}
      </p>
    </Sheet>
  )
}

/** On the sign-in screen too: a phone on an old version must be able to update before anyone signs in. */
export function UpdateOffer() {
  const update = useStore(updateStore)
  const waiting = useWaitingCount()
  if (!update.waiting) return null
  if (waiting > 0)
    return <Banner message={{ kind: 'neutral', title: copy.sync.updateAfterOutbox(waiting) }} />
  return (
    <button type="button" className="btn primary block" onClick={() => update.apply?.()}>
      <Icon name="sync" />
      {copy.sync.updateReady}
    </button>
  )
}

/** Waiting actions, the age of the last sync once it is over 30 seconds, and refusals (brief 9). */
export function SyncBar() {
  const sync = useStore(syncStore)
  const update = useStore(updateStore)
  const { persisted } = useStore(authStore)
  const waiting = useWaitingCount()
  const now = useNow(5_000)
  const refused = useLive(() => db.outbox.where('status').anyOf(['rejected', 'conflict']).toArray(), [], [])
  const [showRefused, setShowRefused] = useState(false)
  const since = sync.lastSyncAt ? now - sync.lastSyncAt : null
  const stale = since !== null && since > SHOW_AGE_MS
  const strip = since === null || stale || waiting > 0 || refused.length > 0
  return (
    <>
      {strip ? (
        <div className="syncstrip" aria-live="polite">
          {waiting > 0 ? (
            <span className="item">
              <Icon name="clock" />
              {copy.sync.waiting(waiting)}
            </span>
          ) : null}
          {since === null ? (
            <span className="item">
              <Icon name="sync" />
              {copy.sync.neverSynced}
            </span>
          ) : stale ? (
            <span className="item">
              <Icon name="sync" />
              {copy.sync.lastSync(since)}
            </span>
          ) : null}
          <span className="spacer" />
          {refused.length > 0 ? (
            <button type="button" className="pill offline" onClick={() => setShowRefused(true)}>
              <Icon name="warning" />
              {copy.sync.notSavedTitle(refused.length)}
            </button>
          ) : null}
        </div>
      ) : null}
      {update.waiting || sync.updateRequired || persisted === false ? (
        <div className="notices">
          {update.waiting && waiting === 0 ? (
            <button type="button" className="btn primary block" onClick={() => update.apply?.()}>
              <Icon name="sync" />
              {copy.sync.updateReady}
            </button>
          ) : update.waiting ? (
            <Banner message={{ kind: 'neutral', title: copy.sync.updateAfterOutbox(waiting) }} />
          ) : null}
          {sync.updateRequired ? (
            <Banner
              message={{
                kind: 'warn',
                title: waiting === 0 ? copy.sync.updateRequired : copy.sync.updateRequiredWaiting(waiting),
              }}
            />
          ) : null}
          {persisted === false ? (
            <Banner message={{ kind: 'warn', title: copy.sync.persistRefused }} />
          ) : null}
        </div>
      ) : null}
      {showRefused ? (
        <Sheet title={copy.sync.notSavedTitle(refused.length)} onClose={() => setShowRefused(false)}>
          <p className="muted">{copy.sync.notSavedHint}</p>
          <div className="list" style={{ marginTop: 14 }}>
            {refused.map((item) => (
              <div key={item.id} className="list-row">
                <div className="main">
                  <span className="title">{describe(item.type, item.payload)}</span>
                  <span className="meta">{item.error?.message ?? copy.errors.generic}</span>
                </div>
                <button type="button" className="btn small" onClick={() => void dismiss(item)}>
                  {copy.sync.dismiss}
                </button>
              </div>
            ))}
          </div>
          <div className="actions">
            <button type="button" className="btn block" onClick={() => setShowRefused(false)}>
              {copy.common.close}
            </button>
          </div>
        </Sheet>
      ) : null}
    </>
  )
}

function describe(type: string, payload: Record<string, unknown>): string {
  const people = Array.isArray(payload.people) ? (payload.people as Array<{ full_name?: string }>) : []
  const name = (payload.full_name as string | undefined) ?? people[0]?.full_name ?? payload.name
  const slip = payload.slip_number ? ` (slip ${String(payload.slip_number)})` : ''
  return `${copy.actions[type] ?? type}${name ? `: ${String(name)}` : ''}${slip}`
}
