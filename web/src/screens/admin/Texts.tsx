import { useState } from 'react'
import { copy } from '../../copy/en-GB'
import { api } from '../../data/api'
import { Banner, type BannerMessage } from '../../ui/Status'
import { errorMessage, Loading, ReasonSheet, useGet } from './common'

interface OutboxSummary {
  counts: Record<string, number>
  consented: number
  preview: string
}

export function Texts() {
  const query = useGet<OutboxSummary>('/sms/outbox')
  const [banner, setBanner] = useState<BannerMessage | null>(null)
  const [confirmSend, setConfirmSend] = useState(false)
  const [purging, setPurging] = useState(false)
  const run = async (
    path: string,
    body: Record<string, unknown>,
    message: (r: Record<string, number>) => string,
  ) => {
    try {
      const result = await api<Record<string, number>>(path, { method: 'POST', body, timeoutMs: 120_000 })
      setBanner({ kind: 'done', title: message(result) })
      void query.refetch()
    } catch (error) {
      setBanner({ kind: 'warn', title: errorMessage(error) })
    }
  }
  return (
    <div className="stack">
      <h1>{copy.texts.title}</h1>
      <p className="muted">{copy.texts.hint}</p>
      <Banner message={banner} />
      <Loading query={query} />
      {query.data ? (
        <div className="panel">
          <p>{query.data.preview}</p>
          <p className="muted small">
            {Object.entries(query.data.counts)
              .map(([status, n]) => `${status}: ${n}`)
              .join(', ')}
          </p>
        </div>
      ) : null}
      <button
        type="button"
        className="btn block"
        onClick={() => void run('/sms/outbox/build', {}, (r) => copy.texts.queued(r.queued ?? 0))}
      >
        {copy.texts.build}
      </button>
      <button
        type="button"
        className="btn block"
        onClick={() =>
          void run('/sms/outbox/send', { dry_run: true }, (r) => copy.texts.wouldSend(r.would_send ?? 0))
        }
      >
        {copy.texts.dryRun}
      </button>
      <button type="button" className="btn primary block" onClick={() => setConfirmSend(true)}>
        {copy.texts.send}
      </button>
      <section className="section stack">
        <p className="muted">{copy.texts.purgeHint}</p>
        <button type="button" className="btn block" onClick={() => setPurging(true)}>
          {copy.texts.purge}
        </button>
      </section>
      {confirmSend ? (
        <ReasonSheet
          title={copy.texts.send}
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
