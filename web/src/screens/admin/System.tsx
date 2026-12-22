import { useState } from 'react'
import { copy } from '../../copy/en-GB'
import { download } from '../../data/api'
import { clock, number } from '../../lib/format'
import { Icon, type IconName } from '../../ui/Icon'
import { Card, EmptyState, PageHeader, Stat } from '../../ui/Layout'
import { Banner, type BannerMessage } from '../../ui/Status'
import { errorMessage, Loading, ReasonSheet, useGet, useSend } from './common'

type Level = 'ok' | 'warning' | 'problem'

interface Check {
  key: string
  level: Level
  value: unknown
}

interface Alert {
  kind: 'second_attempt' | 'fast_phone'
  level: Level
  at?: string
  device?: string | null
  staff?: string | null
  household?: string | null
  count?: number
  median?: number
}

interface StatusResponse {
  version: string
  server_time: string
  event: { name: string; status: string; date: string }
  counts: Record<string, number>
  checks: Check[]
  alerts: Alert[]
  edit_until: string | null
}

interface SessionRow {
  id: number
  staff: string
  role: string
  device: string
  started_at: string
  last_sync_at: string | null
  outbox_pending: number
  current: boolean
}

interface DeviceRow {
  id: string
  label: string
  claimed: boolean
  revoked: boolean
}

/** Ok, Warning and Problem always come with a word and an icon (docs/brand.md), never colour alone. */
const LEVEL_ICON: Record<Level, IconName> = { ok: 'tick', warning: 'warning', problem: 'alert' }

function LevelTag({ level }: { level: Level }) {
  return (
    <span className={`chip${level === 'ok' ? '' : ' amber'}`}>
      <Icon name={LEVEL_ICON[level]} />
      {copy.system.levels[level]}
    </span>
  )
}

type Pending =
  | { kind: 'block'; device: DeviceRow; block: boolean }
  | { kind: 'unlock' }
  | { kind: 'signout'; session: SessionRow }

/** Developer only. Auto-refreshes every 30 seconds. */
export function System() {
  const status = useGet<StatusResponse>('/system/status', 30_000)
  const sessions = useGet<{ sessions: SessionRow[] }>('/system/sessions', 30_000)
  const devices = useGet<{ devices: DeviceRow[] }>('/devices', 30_000)
  const [banner, setBanner] = useState<BannerMessage | null>(null)
  const [pending, setPending] = useState<Pending | null>(null)
  const [fetching, setFetching] = useState<string | null>(null)
  const send = useSend((message) => {
    setBanner(message)
    window.scrollTo({ top: 0, behavior: 'smooth' })
  })
  const data = status.data
  const editOpen = Boolean(data?.edit_until && new Date(data.edit_until).getTime() > Date.now())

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
        title={copy.system.title}
        sub={
          data
            ? `${copy.system.version(data.version)}. ${copy.system.serverTime(clock(data.server_time))}.`
            : copy.system.sub
        }
      />
      <div className="stack loose">
        <Banner message={banner} />
        <Loading query={status} height={120} count={2} />
        {data ? (
          <>
            <Card title={copy.system.title} hint={copy.system.sub} flush>
              <div className="list">
                {data.checks.map((check) => (
                  <div key={check.key} className="list-row compact">
                    <span className="main">
                      <span className="title">{copy.system.checks[check.key] ?? check.key}</span>
                      <span className="meta">{copy.system.checkValue(check.key, check.value)}</span>
                    </span>
                    <LevelTag level={check.level} />
                  </div>
                ))}
              </div>
            </Card>
            <Card title={copy.system.counts} hint={`${data.event.name}, ${data.event.date}`}>
              <div className="stats three">
                {Object.entries(data.counts).map(([key, value]) => (
                  <Stat key={key} label={copy.system.countLabels[key] ?? key} value={number(value)} />
                ))}
              </div>
            </Card>
            <Card title={copy.system.alerts}>
              {data.alerts.length === 0 ? (
                <p className="muted">{copy.system.noAlerts}</p>
              ) : (
                <ul className="stack tight" aria-live="polite">
                  {data.alerts.map((alert, index) => (
                    <li key={index} className="banner warn">
                      <span className="ico" aria-hidden="true">
                        <Icon name="warning" />
                      </span>
                      <p className="grow">
                        {alert.kind === 'second_attempt'
                          ? copy.system.secondAttempt(
                              alert.household ?? null,
                              alert.device ?? null,
                              alert.staff ?? null,
                              clock(alert.at ?? null),
                            )
                          : copy.system.fastPhone(alert.device ?? '', alert.count ?? 0, alert.median ?? 0)}
                      </p>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
            <Card title={copy.system.editTitle} hint={copy.system.editHint}>
              {editOpen && data.edit_until ? (
                <div className="stack">
                  <Banner message={{ kind: 'warn', title: copy.system.editOpen(clock(data.edit_until)) }} />
                  <button
                    type="button"
                    className="btn"
                    onClick={() =>
                      send.mutate({
                        path: '/system/edit-unlock',
                        body: { lock: true },
                        success: copy.system.locked,
                      })
                    }
                  >
                    <Icon name="lock" />
                    {copy.system.lockEdit}
                  </button>
                </div>
              ) : (
                <button type="button" className="btn" onClick={() => setPending({ kind: 'unlock' })}>
                  <Icon name="unlock" />
                  {copy.system.unlockEdit}
                </button>
              )}
            </Card>
          </>
        ) : null}
        <Card title={copy.system.sessions} hint={copy.system.sessionsHint} flush>
          <Loading query={sessions} height={60} count={2} />
          {sessions.data && sessions.data.sessions.length === 0 ? (
            <EmptyState icon="users" title={copy.system.noSessions} />
          ) : null}
          <div className="list">
            {(sessions.data?.sessions ?? []).map((row) => (
              <div key={row.id} className="list-row wrap">
                <span className="main">
                  <span className="title">
                    {row.staff}{' '}
                    <span className="muted small">{copy.roles[row.role as keyof typeof copy.roles]}</span>
                  </span>
                  <span className="meta">
                    {row.device} ·{' '}
                    {row.last_sync_at
                      ? copy.system.lastSync(clock(row.last_sync_at))
                      : copy.system.neverSynced}
                    {row.outbox_pending ? ` · ${copy.sync.waiting(row.outbox_pending)}` : ''}
                  </span>
                </span>
                {row.current ? (
                  <span className="chip">{copy.system.thisPhone}</span>
                ) : (
                  <button
                    type="button"
                    className="btn small quiet"
                    onClick={() => setPending({ kind: 'signout', session: row })}
                  >
                    <Icon name="logout" />
                    {copy.system.signOut}
                  </button>
                )}
              </div>
            ))}
          </div>
        </Card>
        <Card title={copy.system.phones} hint={copy.system.phonesHint} flush>
          <div className="list">
            {(devices.data?.devices ?? []).map((device) => (
              <div key={device.id} className="list-row compact">
                <span className="main">
                  <span className="title">{device.label}</span>
                </span>
                {device.revoked ? (
                  <>
                    <span className="chip amber">
                      <Icon name="lock" />
                      {copy.system.blocked}
                    </span>
                    <button
                      type="button"
                      className="btn small"
                      onClick={() => setPending({ kind: 'block', device, block: false })}
                    >
                      {copy.system.unblock}
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    className="btn small quiet"
                    onClick={() => setPending({ kind: 'block', device, block: true })}
                  >
                    <Icon name="lock" />
                    {copy.system.block}
                  </button>
                )}
              </div>
            ))}
          </div>
        </Card>
        <Card title={copy.system.exports} hint={copy.system.exportsHint}>
          <div className="downloads">
            {[
              {
                path: '/system/export/audit.csv',
                name: 'kikapu-audit.csv',
                label: copy.system.auditCsv,
                hint: copy.system.auditCsvHint,
              },
              {
                path: '/system/export/handouts.csv',
                name: 'kikapu-handovers.csv',
                label: copy.system.handoutsCsv,
                hint: copy.system.handoutsCsvHint,
              },
              {
                path: '/system/backup.json',
                name: 'kikapu-backup.json',
                label: copy.system.backup,
                hint: copy.system.backupHint,
              },
            ].map((file) => (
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
      </div>
      {pending?.kind === 'unlock' ? (
        <ReasonSheet
          title={copy.system.unlockEdit}
          body={<p className="muted">{copy.system.editHint}</p>}
          confirmLabel={copy.system.unlockEdit}
          confirmIcon="unlock"
          onClose={() => setPending(null)}
          onConfirm={(reason) => {
            send.mutate({ path: '/system/edit-unlock', body: { reason }, success: copy.system.unlocked })
            setPending(null)
          }}
        />
      ) : null}
      {pending?.kind === 'block' ? (
        <ReasonSheet
          title={
            pending.block
              ? copy.system.blockTitle(pending.device.label)
              : copy.system.unblockTitle(pending.device.label)
          }
          body={<p className="muted">{copy.system.phonesHint}</p>}
          confirmLabel={pending.block ? copy.system.block : copy.system.unblock}
          confirmIcon={pending.block ? 'lock' : 'unlock'}
          onClose={() => setPending(null)}
          onConfirm={(reason) => {
            send.mutate({
              path: `/system/devices/${pending.device.id}/${pending.block ? 'block' : 'unblock'}`,
              body: { reason },
              success: copy.system.done,
            })
            setPending(null)
          }}
        />
      ) : null}
      {pending?.kind === 'signout' ? (
        <ReasonSheet
          title={`${copy.system.signOut}: ${pending.session.staff}`}
          confirmLabel={copy.system.signOut}
          confirmIcon="logout"
          onClose={() => setPending(null)}
          onConfirm={(reason) => {
            send.mutate({
              path: `/system/sessions/${pending.session.id}/end`,
              body: { reason },
              success: copy.system.signedOut,
            })
            setPending(null)
          }}
        />
      ) : null}
    </div>
  )
}
