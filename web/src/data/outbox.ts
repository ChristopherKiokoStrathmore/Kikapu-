/**
 * The outbox (brief 9). An action is written to the outbox and laid on the local tables in one Dexie transaction.
 * Status: pending -> sending -> done | rejected | conflict. A send that fails goes back to pending.
 */
import { uuid7 } from '../lib/uuid7'
import { db } from './db'
import {
  mutate,
  stripMeta,
  table,
  touchesOf,
  withTokens,
  type AnyRow,
  type OptimisticContext,
  type TableName,
} from './optimistic'
import type { ActionType, ApiErrorBody, Household, OutboxItem, StoredHousehold, Touch } from './types'

let context: OptimisticContext = { deviceLabel: '', staffName: '' }
const settleListeners = new Set<(item: OutboxItem) => void>()
const enqueueListeners = new Set<() => void>()

export function setOptimisticContext(next: OptimisticContext): void {
  context = next
}

export function onSettled(listener: (item: OutboxItem) => void): () => void {
  settleListeners.add(listener)
  return () => settleListeners.delete(listener)
}

export function onEnqueued(listener: () => void): () => void {
  enqueueListeners.add(listener)
  return () => enqueueListeners.delete(listener)
}

const rowTables = () => [db.outbox, db.households, db.people, db.guests, db.flags, db.meta]

async function layOn(touch: Touch, item: OutboxItem): Promise<void> {
  const target = table(touch.table)
  const current = (await target.get(touch.id)) as AnyRow | undefined
  const next = mutate(touch.table, touch.id, current, item, context)
  if (!next) return
  const pending = current?._pending ?? []
  const server = pending.length ? (current?._server ?? null) : current ? stripMeta(current) : null
  await target.put({ ...stripMeta(next), _server: server, _pending: [...pending, item.id] } as never)
}

export interface EnqueueOptions {
  staffId: string
  at: string
  id?: string
}

export async function enqueue(
  type: ActionType,
  payload: Record<string, unknown>,
  options: EnqueueOptions,
): Promise<OutboxItem> {
  const item: OutboxItem = {
    id: options.id ?? uuid7(),
    type,
    payload,
    at: options.at,
    staff_id: options.staffId,
    event_id: (await db.meta.get('eventId'))?.v as string | undefined,
    status: 'pending',
    touched: [],
    created: Date.now(),
  }
  await db.transaction('rw', rowTables(), async () => {
    item.touched = touchesOf(item)
    item.seq = await db.outbox.add(item)
    for (const touch of item.touched) await layOn(touch, item)
  })
  enqueueListeners.forEach((listener) => listener())
  return item
}

/** Rebuilds a row from the server's copy and the actions still waiting on it. */
async function rebuild(
  name: TableName,
  id: string,
  server: AnyRow | null,
  pendingIds: string[],
): Promise<void> {
  const target = table(name)
  if (pendingIds.length === 0) {
    if (server) await target.put(stripMeta(server) as never)
    else await target.delete(id)
    return
  }
  const items = (await db.outbox.where('id').anyOf(pendingIds).toArray()).sort(
    (a, b) => (a.seq ?? 0) - (b.seq ?? 0),
  )
  let row: AnyRow | undefined = server ?? undefined
  for (const item of items) row = mutate(name, id, row, item, context)
  if (row) {
    await target.put({ ...stripMeta(row), _server: server, _pending: items.map((i) => i.id) } as never)
  } else if (server) {
    await target.put(stripMeta(server) as never)
  } else {
    await target.delete(id)
  }
}

/** A row from /sync. If actions are still waiting on it, they are laid on the new copy again. */
export async function applyServerRow(name: TableName, data: Record<string, unknown>): Promise<void> {
  const row = (name === 'households' ? withTokens(data as unknown as Household) : data) as unknown as AnyRow
  const current = (await table(name).get(row.id)) as AnyRow | undefined
  if (current?._pending?.length) await rebuild(name, row.id, row, current._pending)
  else await table(name).put(row as never)
}

export async function applyServerDelete(name: TableName, id: string): Promise<void> {
  const current = (await table(name).get(id)) as AnyRow | undefined
  if (current?._pending?.length) await rebuild(name, id, null, current._pending)
  else await table(name).delete(id)
}

/** The winner of a refused handover, so the card goes back to red with who, where and when (brief 9). */
async function showWinner(item: OutboxItem, error: ApiErrorBody | null | undefined): Promise<void> {
  const details = (error?.details ?? {}) as Record<string, unknown>
  const houseId =
    (details.household_id as string | undefined) ?? (item.payload.household_id as string | undefined)
  if (!houseId) return
  const house = await db.households.get(houseId)
  if (!house) return
  const collected = {
    handout_id: String(details.handout_id ?? ''),
    device: (details.device as string | null | undefined) ?? null,
    staff:
      (details.staff_name as string | null | undefined) ??
      (details.staff as string | null | undefined) ??
      null,
    at: (details.at as string | null | undefined) ?? null,
  }
  const patch = { status: 'red' as const, collected, collected_at: collected.at }
  const next: StoredHousehold = { ...house, ...patch }
  if (house._pending?.length && house._server) next._server = { ...house._server, ...patch }
  await db.households.put(next)
}

/** A handover the server accepted is no longer "waiting to send". */
function confirmed(row: AnyRow, item: OutboxItem): AnyRow {
  const house = row as StoredHousehold
  if (item.type === 'handout.create' && house.collected?.handout_id === item.id) {
    return { ...house, collected: { ...house.collected, waiting: false } } as AnyRow
  }
  return row
}

export type Outcome = 'done' | 'rejected' | 'conflict'

export async function settle(
  item: OutboxItem,
  outcome: Outcome,
  extra: { error?: ApiErrorBody | null; result?: Record<string, unknown> | null } = {},
): Promise<OutboxItem> {
  const settled: OutboxItem = {
    ...item,
    status: outcome,
    settled: Date.now(),
    error: extra.error ?? null,
    result: extra.result ?? null,
  }
  await db.transaction('rw', rowTables(), async () => {
    await db.outbox.put(settled)
    for (const touch of item.touched) {
      const target = table(touch.table)
      const current = (await target.get(touch.id)) as AnyRow | undefined
      if (!current?._pending?.includes(item.id)) continue
      const remaining = current._pending.filter((id) => id !== item.id)
      if (outcome === 'done') {
        // The server has it now: fold it into the server copy, so a later rollback keeps it.
        const server = (current._server ?? undefined) as AnyRow | undefined
        const folded = mutate(touch.table, touch.id, server, item, context) ?? null
        if (remaining.length) await target.put({ ...current, _server: folded, _pending: remaining } as never)
        else await target.put(confirmed(stripMeta(current), item) as never)
      } else {
        await rebuild(touch.table, touch.id, (current._server ?? null) as AnyRow | null, remaining)
      }
    }
    if (outcome === 'conflict' && item.type === 'handout.create') await showWinner(item, extra.error)
  })
  settleListeners.forEach((listener) => listener(settled))
  return settled
}

/** After the snapshot is cleared, lay the actions still waiting on the empty tables again. */
export async function relayPending(): Promise<void> {
  const waiting = await db.outbox.where('status').anyOf(['pending', 'sending']).sortBy('seq')
  for (const item of waiting) {
    for (const touch of item.touched) await layOn(touch, item)
  }
}

/**
 * Actions saved during a different event must never be sent with this event's sign-in: the server would file
 * them under the new event. They are kept, marked not saved, so the person can see what was lost.
 */
export async function holdBackOtherEvent(message: string): Promise<number> {
  const waiting = await db.outbox.where('status').anyOf(['pending', 'sending']).toArray()
  if (!waiting.length) return 0
  const now = Date.now()
  await db.outbox.bulkPut(
    waiting.map((item) => ({
      ...item,
      status: 'rejected' as const,
      settled: now,
      error: { code: 'other_event', message, details: {} },
    })),
  )
  return waiting.length
}

/** A send that never got an answer: try again. The server is idempotent by action id. */
export async function backToPending(items: OutboxItem[]): Promise<void> {
  await db.outbox.bulkPut(items.map((item) => ({ ...item, status: 'pending' as const })))
}

export async function recoverSending(): Promise<void> {
  const stuck = await db.outbox.where('status').equals('sending').toArray()
  if (stuck.length) await backToPending(stuck)
}

/** The next actions to send, in order, all from the same event, so each batch goes to the event it was made in. */
export async function nextBatch(size: number): Promise<OutboxItem[]> {
  const pending = await db.outbox.where('status').equals('pending').sortBy('seq')
  const first = pending[0]
  if (!first) return []
  const batch: OutboxItem[] = []
  for (const item of pending) {
    if (batch.length >= size || item.event_id !== first.event_id) break
    batch.push(item)
  }
  return batch
}

/** Hold back only the actions made in an event that is neither the real event nor its practice twin. */
export async function holdBackOutside(family: string[], message: string): Promise<number> {
  const waiting = await db.outbox.where('status').anyOf(['pending', 'sending']).toArray()
  const outside = waiting.filter((item) => item.event_id && !family.includes(item.event_id))
  if (!outside.length) return 0
  const now = Date.now()
  await db.outbox.bulkPut(
    outside.map((item) => ({
      ...item,
      status: 'rejected' as const,
      settled: now,
      error: { code: 'other_event', message, details: {} },
    })),
  )
  return outside.length
}

export async function markSending(items: OutboxItem[]): Promise<void> {
  await db.outbox.bulkPut(items.map((item) => ({ ...item, status: 'sending' as const })))
}

export async function waitingCount(): Promise<number> {
  return db.outbox.where('status').anyOf(['pending', 'sending']).count()
}

/** Done actions are kept for ten minutes; refused ones stay until someone has read them. */
export async function pruneDone(olderThanMs = 10 * 60_000): Promise<void> {
  const cutoff = Date.now() - olderThanMs
  const old = await db.outbox
    .where('status')
    .equals('done')
    .filter((item) => (item.settled ?? 0) < cutoff)
    .primaryKeys()
  if (old.length) await db.outbox.bulkDelete(old)
}

export async function dismiss(item: OutboxItem): Promise<void> {
  if (item.seq !== undefined) await db.outbox.delete(item.seq)
}
