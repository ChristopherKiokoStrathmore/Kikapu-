import { useState } from 'react'
import { copy } from '../../copy/en-GB'
import { age, number } from '../../lib/format'
import { Icon } from '../../ui/Icon'
import { Card, PageHeader, Stat } from '../../ui/Layout'
import { Banner, type BannerMessage } from '../../ui/Status'
import { Loading, ReasonSheet, useGet, useSend } from './common'

interface DeviceRow {
  id: string
  label: string
  short_code: string
  claimed: boolean
  revoked: boolean
  staff: string | null
  sync_age_seconds: number | null
  outbox_pending: number
  app_version: string
  unhealthy?: boolean
}

type Pending = { title: string; hint: string; path: string; label: string; success: string }

export function Phones() {
  const devices = useGet<{ devices: DeviceRow[] }>('/devices', 15_000)
  const [banner, setBanner] = useState<BannerMessage | null>(null)
  const [pending, setPending] = useState<Pending | null>(null)
  const send = useSend((message) => {
    setBanner(message)
    window.scrollTo({ top: 0, behavior: 'smooth' })
  })
  const list = devices.data?.devices ?? []
  const inUse = list.filter((d) => d.claimed && !d.revoked)
  const waiting = inUse.reduce((sum, d) => sum + d.outbox_pending, 0)
  return (
    <div>
      <PageHeader title={copy.phones.title} sub={copy.phones.sub} />
      <div className="stack loose">
        <Banner message={banner} />
        <div className="stats three">
          <Stat label={copy.phones.inUse} icon="phone" value={number(inUse.length)} />
          <Stat
            label={copy.phones.free}
            icon="phone"
            value={number(list.filter((d) => !d.claimed && !d.revoked).length)}
          />
          <Stat label={copy.phones.waitingActions} icon="clock" value={number(waiting)} />
        </div>
        <Card title={copy.phones.devicesTitle} hint={copy.phones.devicesHint} flush>
          <Loading query={devices} height={64} count={3} />
          <div className="list">
            {list.map((device) => (
              <div key={device.id} className="list-row wrap">
                <span className="dot-ico neutral ico-lg" aria-hidden="true">
                  <Icon name="phone" />
                </span>
                <span className="main">
                  <span className="title">
                    {device.label} <span className="muted small">{device.short_code}</span>
                  </span>
                  <span className="meta">
                    {device.revoked
                      ? copy.phones.switchedOffTag
                      : device.claimed
                        ? `${device.staff ?? '-'} · ${
                            device.sync_age_seconds === null
                              ? copy.admin.never
                              : copy.admin.syncedAgo(age(device.sync_age_seconds * 1000))
                          }${device.outbox_pending ? ` · ${copy.sync.waiting(device.outbox_pending)}` : ''}${
                            device.app_version ? ` · ${copy.login.version(device.app_version)}` : ''
                          }`
                        : copy.phones.notInUse}
                  </span>
                </span>
                <span className="actions">
                  {device.claimed && !device.revoked ? (
                    <button
                      type="button"
                      className="btn small"
                      onClick={() =>
                        setPending({
                          title: copy.phones.release,
                          hint: copy.phones.releaseHint,
                          path: `/devices/${device.id}/release`,
                          label: copy.phones.release,
                          success: copy.phones.released,
                        })
                      }
                    >
                      <Icon name="unlock" />
                      {copy.phones.release}
                    </button>
                  ) : null}
                  {!device.revoked ? (
                    <button
                      type="button"
                      className="btn small quiet"
                      onClick={() =>
                        setPending({
                          title: copy.phones.switchOff(device.label),
                          hint: copy.phones.switchOffHint,
                          path: `/devices/${device.id}/revoke`,
                          label: copy.phones.switchOffShort,
                          success: copy.phones.switchedOff,
                        })
                      }
                    >
                      <Icon name="power" />
                      {copy.phones.switchOffShort}
                    </button>
                  ) : null}
                </span>
              </div>
            ))}
          </div>
        </Card>
      </div>
      {pending ? (
        <ReasonSheet
          title={pending.title}
          body={<p className="muted">{pending.hint}</p>}
          confirmLabel={pending.label}
          onClose={() => setPending(null)}
          onConfirm={(reason) => {
            send.mutate({ path: pending.path, body: { reason }, success: pending.success })
            setPending(null)
          }}
        />
      ) : null}
    </div>
  )
}
