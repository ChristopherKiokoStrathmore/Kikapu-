import { useState } from 'react'
import { copy } from '../../copy/en-GB'
import { api } from '../../data/api'
import { useMeta } from '../../data/hooks'
import type { EventInfo } from '../../data/types'
import { number } from '../../lib/format'
import { Icon } from '../../ui/Icon'
import { Card, PageHeader, Stat } from '../../ui/Layout'
import { Banner, type BannerMessage } from '../../ui/Status'
import { ConfirmSheet, errorMessage, Loading, ReasonSheet, useGet } from './common'

interface OutboxSummary {
  counts: Record<string, number>
  consented: number
  preview: string
}

/** After the day: prepare, check, then send the one thank-you text, and delete guest details when asked. */
export function Texts() {
  const query = useGet<OutboxSummary>('/sms/outbox')
  const event = useMeta<EventInfo | null>('event', null)
  const [banner, setBanner] = useState<BannerMessage | null>(null)
  const [confirmSend, setConfirmSend] = useState(false)
  const [purging, setPurging] = useState(false)
  const [busy, setBusy] = useState<string | null>(null)
  const run = async (
    path: string,
    body: Record<string, unknown>,
    message: (r: Record<string, number>) => string,
  ) => {
    setBusy(path)
    try {
      const result = await api<Record<string, number>>(path, { method: 'POST', body, timeoutMs: 120_000 })
      setBanner({ kind: 'done', title: message(result) })
      void query.refetch()
    } catch (error) {
      setBanner({ kind: 'warn', title: errorMessage(error) })
    } finally {
      setBusy(null)
      window.scrollTo({ top: 0, behavior: 'smooth' })
    }
  }
  const counts = query.data?.counts ?? {}
  const queued = counts.queued ?? 0
  const live = event?.status === 'live'
  return (
    <div>
      <PageHeader title={copy.texts.title} sub={copy.texts.hint} />
      <div className="stack loose">
        <Banner message={banner} />
        {live ? <Banner message={{ kind: 'info', title: copy.texts.afterTheDay }} /> : null}
        <Loading query={query} height={120} />
        {query.data ? (
          <>
            <div className="stats four">
              <Stat label={copy.texts.consented} icon="tick" value={number(query.data.consented)} />
              <Stat label={copy.texts.queuedLabel} icon="clock" value={number(queued)} />
              <Stat label={copy.texts.sentLabel} icon="send" value={number(counts.sent ?? 0)} />
              <Stat label={copy.texts.failedLabel} icon="warning" value={number(counts.failed ?? 0)} />
            </div>
            <Card title={copy.settings.previewTitle} hint={copy.texts.previewHint}>
              <div className="sms-preview">{query.data.preview}</div>
              <p className="muted small mt-s">{copy.settings.chars(query.data.preview.length)}</p>
            </Card>
          </>
        ) : null}
        <Card title={copy.texts.stepsTitle}>
          <ol className="texts-steps">
            <li>
              <span className="n" aria-hidden="true">
                1
              </span>
              <div className="grow">
                <strong>{copy.texts.build}</strong>
                <p className="muted small">{copy.texts.buildHint}</p>
              </div>
              <button
                type="button"
                className="btn"
                disabled={live || busy !== null}
                onClick={() => void run('/sms/outbox/build', {}, (r) => copy.texts.queued(r.queued ?? 0))}
              >
                <Icon name="clipboard" />
                {copy.texts.buildShort}
              </button>
            </li>
            <li>
              <span className="n" aria-hidden="true">
                2
              </span>
              <div className="grow">
                <strong>{copy.texts.dryRun}</strong>
                <p className="muted small">{copy.texts.dryRunHint}</p>
              </div>
              <button
                type="button"
                className="btn"
                disabled={live || busy !== null || queued === 0}
                onClick={() =>
                  void run('/sms/outbox/send', { dry_run: true }, (r) =>
                    copy.texts.wouldSend(r.would_send ?? 0),
                  )
                }
              >
                <Icon name="search" />
                {copy.texts.dryRunShort}
              </button>
            </li>
            <li>
              <span className="n" aria-hidden="true">
                3
              </span>
              <div className="grow">
                <strong>{copy.texts.send}</strong>
                <p className="muted small">{copy.texts.sendHint}</p>
              </div>
              <button
                type="button"
                className="btn primary"
                disabled={live || busy !== null || queued === 0}
                onClick={() => setConfirmSend(true)}
              >
                <Icon name="send" />
                {copy.texts.sendShort}
              </button>
            </li>
          </ol>
        </Card>
        <Card title={copy.texts.purgeTitle} hint={copy.texts.purgeHint}>
          <button type="button" className="btn" onClick={() => setPurging(true)} disabled={busy !== null}>
            <Icon name="trash" />
            {copy.texts.purge}
          </button>
        </Card>
      </div>
      {confirmSend ? (
        <ConfirmSheet
          title={copy.texts.send}
          body={<p>{copy.texts.sendConfirm(queued)}</p>}
          confirmLabel={copy.texts.sendShort}
          confirmIcon="send"
          onClose={() => setConfirmSend(false)}
          onConfirm={() => {
            setConfirmSend(false)
            void run('/sms/outbox/send', { dry_run: false }, (r) => copy.texts.sent(r.sent ?? 0))
          }}
        />
      ) : null}
      {purging ? (
        <ReasonSheet
          title={copy.texts.purge}
          body={<Banner message={{ kind: 'warn', title: copy.texts.purgeWarn }} />}
          confirmLabel={copy.texts.purge}
          confirmIcon="trash"
          onClose={() => setPurging(false)}
          onConfirm={(reason) => {
            setPurging(false)
            void run('/guests/purge', { everyone: true, reason }, (r) => copy.texts.purged(r.deleted ?? 0))
          }}
        />
      ) : null}
    </div>
  )
}
