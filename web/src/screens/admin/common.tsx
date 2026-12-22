/** Admin screens read online (TanStack Query) and write through the API: the administrator has a connection. */
import { useMutation, useQuery, useQueryClient, type UseQueryResult } from '@tanstack/react-query'
import { useState, type ReactNode } from 'react'
import { copy } from '../../copy/en-GB'
import { api, ApiFailure, type RequestOptions } from '../../data/api'
import { Field } from '../../ui/Field'
import { Icon, type IconName } from '../../ui/Icon'
import { Skeleton } from '../../ui/Layout'
import { Sheet } from '../../ui/Sheet'
import { Banner, type BannerMessage } from '../../ui/Status'

export function useGet<T>(path: string, refetchMs?: number): UseQueryResult<T> {
  return useQuery({
    queryKey: [path],
    queryFn: () => api<T>(path),
    ...(refetchMs ? { refetchInterval: refetchMs } : {}),
  })
}

export function errorMessage(error: unknown): string {
  if (error instanceof ApiFailure) return error.status === 0 ? copy.errors.offlineAdmin : error.message
  return copy.errors.generic
}

/** A placeholder shaped like the content while it loads; the error in a banner if it fails. */
export function Loading({
  query,
  height = 120,
  count = 1,
}: {
  query: { isLoading: boolean; error: unknown }
  height?: number
  count?: number
}) {
  if (query.isLoading) return <Skeleton height={height} count={count} />
  if (query.error) return <Banner message={{ kind: 'warn', title: errorMessage(query.error) }} />
  return null
}

/** A write that refreshes every admin read afterwards and reports in a banner. */
export function useSend(onBanner: (message: BannerMessage) => void) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: ({ path, ...options }: RequestOptions & { path: string; success?: string }) =>
      api<Record<string, unknown>>(path, { method: 'POST', ...options }),
    onSuccess: (_data, variables) => {
      void client.invalidateQueries()
      if (variables.success) onBanner({ kind: 'done', title: variables.success })
    },
    onError: (error) => onBanner({ kind: 'warn', title: errorMessage(error) }),
  })
}

/** Every change that matters asks why, and the reason goes in the audit log. */
export function ReasonSheet({
  title,
  body,
  confirmLabel,
  confirmIcon = 'tick',
  onConfirm,
  onClose,
}: {
  title: string
  body?: ReactNode
  confirmLabel?: string
  confirmIcon?: IconName
  onConfirm: (reason: string) => void
  onClose: () => void
}) {
  const [reason, setReason] = useState('')
  return (
    <Sheet title={title} onClose={onClose}>
      <div className="stack">
        {body}
        <Field label={copy.common.reason} hint={copy.common.reasonHint}>
          <input
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            maxLength={300}
            autoFocus
          />
        </Field>
      </div>
      <div className="actions">
        <button
          type="button"
          className="btn primary block"
          disabled={!reason.trim()}
          onClick={() => onConfirm(reason.trim())}
        >
          <Icon name={confirmIcon} />
          {confirmLabel ?? copy.common.confirm}
        </button>
        <button type="button" className="btn quiet block" onClick={onClose}>
          {copy.common.cancel}
        </button>
      </div>
    </Sheet>
  )
}

/** A yes-or-no check before a step that is hard to undo. */
export function ConfirmSheet({
  title,
  body,
  confirmLabel,
  confirmIcon = 'tick',
  onConfirm,
  onClose,
}: {
  title: string
  body: ReactNode
  confirmLabel: string
  confirmIcon?: IconName
  onConfirm: () => void
  onClose: () => void
}) {
  return (
    <Sheet title={title} onClose={onClose}>
      <div className="stack">{body}</div>
      <div className="actions">
        <button type="button" className="btn primary block" onClick={onConfirm}>
          <Icon name={confirmIcon} />
          {confirmLabel}
        </button>
        <button type="button" className="btn quiet block" onClick={onClose}>
          {copy.common.cancel}
        </button>
      </div>
    </Sheet>
  )
}
