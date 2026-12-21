import { useState, type ReactNode } from 'react'
import { Link, NavLink } from 'react-router'
import { copy } from '../copy/en-GB'
import { db } from '../data/db'
import { useLive, useNow, useStore, useWaitingCount } from '../data/hooks'
import { dismiss } from '../data/outbox'
import { authStore, lockNow, signOut } from '../data/session'
import { syncStore } from '../data/sync'
import type { Staff } from '../data/types'
import { updateStore } from '../data/update'
import { APP_VERSION, SHOW_AGE_MS } from '../lib/config'
import { BasketMark, Icon } from './Icon'
import { Banner } from './Status'
import { Sheet } from './Sheet'

interface Tab {
  to: string
  label: string
  end?: boolean
}

export function tabsFor(staff: Staff): Tab[] {
  const review = staff.is_named_deacon || staff.role === 'admin'
  const tabs: Tab[] = []
  if (staff.role === 'admin') tabs.push({ to: '/admin', label: copy.nav.board, end: true })
  if (staff.role === 'desk' || staff.role === 'admin') tabs.push({ to: '/desk', label: copy.nav.desk })
  if (staff.role === 'lorry' || staff.role === 'admin') tabs.push({ to: '/lorry', label: copy.nav.lorry })
  if (staff.role === 'gate' || staff.role === 'admin') tabs.push({ to: '/gate', label: copy.nav.gate })
  if (review) tabs.push({ to: '/review', label: copy.nav.review })
  if (staff.role === 'admin') {
    tabs.push(
      { to: '/admin/conflicts', label: copy.nav.conflicts },
      { to: '/admin/settings', label: copy.nav.settings },
      { to: '/admin/stock', label: copy.nav.stock },
      { to: '/admin/phones', label: copy.nav.phones },
      { to: '/admin/paper', label: copy.nav.paper },
      { to: '/admin/reports', label: copy.nav.reports },
      { to: '/admin/texts', label: copy.nav.texts },
      { to: '/admin/audit', label: copy.nav.audit },
    )
  }
  return tabs
}

export function Shell({ children, wide = false }: { children: ReactNode; wide?: boolean }) {
  const { session } = useStore(authStore)
  const [menu, setMenu] = useState(false)
  if (!session) return null
  const tabs = tabsFor(session.staff)
  return (
    <>
      <header className="topbar">
        <div className="topbar-row">
          <Link to="/" className="brand" aria-label={copy.app.name}>
            <BasketMark />
            <span>{copy.app.name}</span>
          </Link>
          <button type="button" className="who chip" onClick={() => setMenu(true)}>
            <span>
              <strong>{session.staff.name}</strong>
              {session.device.label}, {copy.roles[session.staff.role]}
            </span>
          </button>
        </div>
        {tabs.length > 1 ? (
          <nav className="tabs" aria-label={copy.nav.screens}>
            {tabs.map((tab) => (
              <NavLink key={tab.to} to={tab.to} end={tab.end ?? false}>
                {tab.label}
              </NavLink>
            ))}
          </nav>
        ) : null}
      </header>
      <SyncBar />
      <main className={wide ? 'wide' : ''}>{children}</main>
      {menu ? <AccountSheet onClose={() => setMenu(false)} /> : null}
    </>
  )
}

function AccountSheet({ onClose }: { onClose: () => void }) {
  const waiting = useWaitingCount()
  const [confirming, setConfirming] = useState(false)
  return (
    <Sheet title={copy.app.name} onClose={onClose}>
      <p className="muted small">{copy.login.version(APP_VERSION)}</p>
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
              {copy.common.signOut}
            </button>
          </>
        )}
        <button type="button" className="btn quiet block" onClick={onClose}>
          {copy.common.close}
        </button>
      </div>
    </Sheet>
  )
}

/** Online, Offline or N waiting, and the age of the last sync once it is over 30 seconds (brief 9). */
export function SyncBar() {
  const sync = useStore(syncStore)
  const update = useStore(updateStore)
  const { persisted } = useStore(authStore)
  const waiting = useWaitingCount()
  const now = useNow(5_000)
  const refused = useLive(() => db.outbox.where('status').anyOf(['rejected', 'conflict']).toArray(), [], [])
  const [showRefused, setShowRefused] = useState(false)
  const since = sync.lastSyncAt ? now - sync.lastSyncAt : null
  return (
    <>
      <div className="statusbar" aria-live="polite">
        {sync.online ? (
          <span className="chip">
            <Icon name="tick" />
            {copy.sync.online}
          </span>
        ) : (
          <span className="chip offline">
            <Icon name="cloudOff" />
            {copy.sync.offline}
          </span>
        )}
        {waiting > 0 ? (
          <span className="chip">
            <Icon name="clock" />
            {copy.sync.waiting(waiting)}
          </span>
        ) : null}
        {since === null ? (
          <span>{copy.sync.neverSynced}</span>
        ) : since > SHOW_AGE_MS ? (
          <span>{copy.sync.lastSync(since)}</span>
        ) : null}
        <span className="spacer" />
        {refused.length > 0 ? (
          <button type="button" className="chip offline" onClick={() => setShowRefused(true)}>
            <Icon name="warning" />
            {copy.sync.notSavedTitle(refused.length)}
          </button>
        ) : null}
      </div>
      {update.waiting || sync.updateRequired || persisted === false ? (
        <div style={{ padding: '8px var(--gap) 0', maxWidth: 760, margin: '0 auto', width: '100%' }}>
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
          <div className="stack">
            {refused.map((item) => (
              <div key={item.id} className="card">
                <p>
                  <strong>{describe(item.type, item.payload)}</strong>
                </p>
                <p>{item.error?.message ?? copy.errors.generic}</p>
                <button type="button" className="btn small quiet" onClick={() => void dismiss(item)}>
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
