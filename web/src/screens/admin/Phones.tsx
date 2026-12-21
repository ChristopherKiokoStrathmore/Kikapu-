import { useState } from 'react'
import { copy } from '../../copy/en-GB'
import { age } from '../../lib/format'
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
}

interface StaffRow {
  id: string
  code: string
  name: string
  role: string
  is_named_deacon: boolean
  active: boolean
  locked: boolean
  locked_until: string | null
}

type Pending = { title: string; path: string }

export function Phones() {
  const devices = useGet<{ devices: DeviceRow[] }>('/devices', 15_000)
  const staff = useGet<{ staff: StaffRow[] }>('/staff', 30_000)
  const [banner, setBanner] = useState<BannerMessage | null>(null)
  const [pending, setPending] = useState<Pending | null>(null)
  const send = useSend(setBanner)
  return (
    <div className="stack">
      <h1>{copy.phones.title}</h1>
      <Banner message={banner} />
      <Loading query={devices} />
      <div className="table-wrap">
        <table className="data">
          <thead>
            <tr>
              <th>{copy.login.deviceLabel}</th>
              <th>{copy.audit.who}</th>
              <th>{copy.admin.lastSync}</th>
              <th className="num">{copy.admin.waiting}</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {(devices.data?.devices ?? []).map((device) => (
              <tr key={device.id}>
                <td>
                  {device.label} <span className="muted small">{device.short_code}</span>
                </td>
                <td>{device.staff ?? '-'}</td>
                <td>
                  {device.sync_age_seconds === null ? copy.admin.never : age(device.sync_age_seconds * 1000)}
                </td>
                <td className="num">{device.outbox_pending}</td>
                <td>
                  {device.claimed ? (
                    <button
                      type="button"
                      className="btn small quiet"
                      onClick={() =>
                        setPending({ title: copy.phones.release, path: `/devices/${device.id}/release` })
                      }
                    >
                      {copy.phones.release}
                    </button>
                  ) : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <h2>{copy.phones.staff}</h2>
      <Loading query={staff} />
      <div className="table-wrap">
        <table className="data">
          <tbody>
            {(staff.data?.staff ?? []).map((person) => (
              <tr key={person.id}>
                <td>
                  <strong>{person.code}</strong> {person.name}
                  <div className="muted small">
                    {copy.roles[person.role as keyof typeof copy.roles] ?? person.role}
                    {person.is_named_deacon ? `, ${copy.review.title}` : ''}
                    {person.locked && person.locked_until
                      ? `. ${copy.phones.lockedUntil(person.locked_until)}`
                      : ''}
                  </div>
                </td>
                <td>
                  <div className="row">
                    {person.locked ? (
                      <button
                        type="button"
                        className="btn small"
                        onClick={() =>
                          send.mutate({
                            path: `/staff/${person.id}/unlock`,
                            body: {},
                            success: copy.phones.revoked,
                          })
                        }
                      >
                        {copy.phones.unlock}
                      </button>
                    ) : null}
                    <button
                      type="button"
                      className="btn small quiet"
                      onClick={() =>
                        setPending({ title: copy.phones.revoke, path: `/staff/${person.id}/revoke` })
                      }
                    >
                      {copy.phones.revoke}
                    </button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {pending ? (
        <ReasonSheet
          title={pending.title}
          onClose={() => setPending(null)}
          onConfirm={(reason) => {
            send.mutate({ path: pending.path, body: { reason }, success: copy.phones.revoked })
            setPending(null)
          }}
        />
      ) : null}
    </div>
  )
}
