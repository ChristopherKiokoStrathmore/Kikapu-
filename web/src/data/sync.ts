/**
 * The sync engine (brief 9): send waiting actions in batches of up to 50 in seq order, then pull /sync until there
 * is nothing more. Every 5 seconds while the screen is on; at once when the phone comes back online or an action is
 * saved. Network errors and 5xx back off with full jitter from 1 to 30 seconds.
 */
import { backoffDelay } from '../lib/backoff'
import { BATCH_SIZE, PAGE_SIZE, POLL_MS } from '../lib/config'
import { api, ApiFailure, hasAuth } from './api'
import { clearSnapshot, db, getMeta, setMeta } from './db'
import {
  applyServerDelete,
  applyServerRow,
  backToPending,
  markSending,
  nextBatch,
  onEnqueued,
  onSettled,
  pruneDone,
  recoverSending,
  relayPending,
  settle,
  waitingCount,
} from './outbox'
import type { TableName } from './optimistic'
import { actionResults, syncPage, type SyncChange } from './schemas'
import { authStore, tokenRejected } from './session'
import { createStore } from './store'
import type { Board, Deacon, EventInfo, OutboxItem, StockItem } from './types'

export interface SyncState {
  online: boolean
  syncing: boolean
  lastSyncAt: number | null
  fullSyncAt: number | null
  updateRequired: boolean
  lastError: string | null
}

export const syncStore = createStore<SyncState>({
  online: typeof navigator === 'undefined' ? true : navigator.onLine,
  syncing: false,
  lastSyncAt: null,
  fullSyncAt: null,
  updateRequired: false,
  lastError: null,
})

const ENTITY_TABLES: Record<string, TableName> = {
  household: 'households',
  person: 'people',
  guest: 'guests',
  flag: 'flags',
}

const REFERENCE_EVERY_MS = 5 * 60_000

async function applyChange(change: SyncChange): Promise<void> {
  const tableName = ENTITY_TABLES[change.entity]
  if (tableName) {
    if (change.op === 'delete' || change.data === null) await applyServerDelete(tableName, change.entity_id)
    else await applyServerRow(tableName, change.data as Record<string, unknown>)
    return
  }
  if (change.entity === 'event' && change.data) await setMeta('event', change.data)
  if (change.entity === 'stock' && change.data) {
    await setMeta('stock', (change.data as { items?: StockItem[] }).items ?? [])
  }
}

function wire(item: OutboxItem) {
  return {
    id: item.id,
    seq: item.seq,
    type: item.type,
    at: item.at,
    staff_id: item.staff_id,
    payload: item.payload,
  }
}

export class SyncEngine {
  private timer: ReturnType<typeof setTimeout> | undefined
  private running = false
  private again = false
  private attempt = 0
  private started = false
  private lastReference = 0
  private detach: Array<() => void> = []

  async start(): Promise<void> {
    if (this.started) return
    this.started = true
    await recoverSending()
    const fullSyncAt = await getMeta<number>('fullSyncAt')
    syncStore.set((state) => ({ ...state, fullSyncAt: fullSyncAt ?? null }))
    const onOnline = () => this.kick()
    const onOffline = () => syncStore.set((state) => ({ ...state, online: false }))
    const onVisible = () => {
      if (document.visibilityState === 'visible') this.kick()
    }
    window.addEventListener('online', onOnline)
    window.addEventListener('offline', onOffline)
    document.addEventListener('visibilitychange', onVisible)
    this.detach.push(
      () => window.removeEventListener('online', onOnline),
      () => window.removeEventListener('offline', onOffline),
      () => document.removeEventListener('visibilitychange', onVisible),
      onEnqueued(() => this.kick()),
    )
    this.kick()
  }

  stop(): void {
    this.started = false
    clearTimeout(this.timer)
    this.detach.forEach((off) => off())
    this.detach = []
  }

  /** Run a cycle now (or straight after the one that is running). */
  kick(delay = 0): void {
    if (!this.started) return
    if (this.running) {
      this.again = true
      return
    }
    clearTimeout(this.timer)
    this.timer = setTimeout(() => void this.cycle(), delay)
  }

  private schedule(ms: number): void {
    clearTimeout(this.timer)
    if (!this.started) return
    // Polling pauses while the screen is off; it runs once at once when the screen comes back (brief 15).
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return
    this.timer = setTimeout(() => void this.cycle(), ms)
  }

  async cycle(): Promise<void> {
    // Sync carries on behind the idle lock: the lock hides the screen, not the outbox.
    if (!this.started || !hasAuth()) return
    if (this.running) {
      this.again = true
      return
    }
    this.running = true
    syncStore.set((state) => ({ ...state, syncing: true }))
    let next = POLL_MS
    try {
      await this.push()
      await this.pull()
      await this.reference()
      this.attempt = 0
      syncStore.set((state) => ({ ...state, online: true, lastSyncAt: Date.now(), lastError: null }))
      void pruneDone()
    } catch (error) {
      next = await this.failed(error)
    } finally {
      this.running = false
      syncStore.set((state) => ({ ...state, syncing: false }))
      if (this.again) {
        this.again = false
        next = next < 0 ? next : 0
      }
      if (next >= 0) this.schedule(next)
    }
  }

  private async failed(error: unknown): Promise<number> {
    if (error instanceof ApiFailure) {
      if (error.status === 401) {
        await tokenRejected()
        return -1
      }
      if (error.status === 426) {
        syncStore.set((state) => ({ ...state, updateRequired: true, online: true, lastError: error.message }))
        return 60_000
      }
      this.attempt += 1
      syncStore.set((state) => ({ ...state, online: error.status !== 0, lastError: error.message }))
      return backoffDelay(this.attempt)
    }
    this.attempt += 1
    syncStore.set((state) => ({
      ...state,
      lastError: error instanceof Error ? error.message : String(error),
    }))
    return backoffDelay(this.attempt)
  }

  /** Sends every waiting action, 50 at a time. Stops at a server error so nothing is sent out of order. */
  private async push(): Promise<void> {
    for (let round = 0; round < 40; round += 1) {
      const batch = await nextBatch(BATCH_SIZE)
      if (batch.length === 0) return
      await markSending(batch)
      let raw: unknown
      try {
        const eventId = batch[0]?.event_id
        raw = await api('/actions', {
          method: 'POST',
          body: { actions: batch.map(wire) },
          timeoutMs: 20_000,
          ...(eventId ? { headers: { 'X-Event-Id': eventId } } : {}),
        })
      } catch (error) {
        await backToPending(batch)
        throw error
      }
      const { results } = actionResults.parse(raw)
      const byId = new Map(results.map((result) => [result.id, result]))
      const retry: OutboxItem[] = []
      for (const item of batch) {
        const result = byId.get(item.id)
        if (!result || result.status === 'error') {
          retry.push(item)
        } else if (result.status === 'applied') {
          const { id: _id, status: _status, ...rest } = result
          await settle(item, 'done', { result: rest })
        } else {
          await settle(item, result.status, { error: result.error ?? null })
        }
      }
      if (retry.length) {
        await backToPending(retry)
        throw new ApiFailure(503, 'not_processed', 'Some actions were not processed yet.')
      }
    }
  }

  private async pull(): Promise<void> {
    let cursor = (await getMeta<number>('cursor')) ?? 0
    for (let page = 0; page < 200; page += 1) {
      const waiting = await waitingCount()
      const raw = await api<unknown>(`/sync?since=${cursor}&limit=${PAGE_SIZE}`, {
        headers: { 'X-Outbox-Pending': String(waiting) },
        timeoutMs: 30_000,
      })
      const data = syncPage.parse(raw)
      const knownEvent = await getMeta<string>('eventId')
      if (data.event_id && knownEvent && data.event_id !== knownEvent) {
        // Practice mode was switched on or off (D66): drop this copy and start again from the new event.
        // Waiting actions keep their own event and are still sent there.
        await clearSnapshot()
        await setMeta('eventId', data.event_id)
        await relayPending()
        this.lastReference = 0
        await this.reference(true)
        cursor = 0
        continue
      }
      if (data.reset) {
        // The server's feed is behind this phone (a restored database): start again from a full snapshot.
        // relayPending reads the outbox, so the outbox must be in this transaction too.
        await db.transaction(
          'rw',
          [db.outbox, db.households, db.people, db.guests, db.flags, db.meta],
          async () => {
            await Promise.all([db.households.clear(), db.people.clear(), db.guests.clear(), db.flags.clear()])
            await setMeta('cursor', 0)
            await relayPending()
          },
        )
        cursor = 0
        continue
      }
      await db.transaction(
        'rw',
        [db.outbox, db.households, db.people, db.guests, db.flags, db.meta],
        async () => {
          for (const change of data.changes) await applyChange(change)
          await setMeta('cursor', data.cursor)
          if (data.board) await setMeta('board', { ...(data.board as Board), at: Date.now() })
        },
      )
      cursor = data.cursor
      if (!data.more) {
        const now = Date.now()
        await setMeta('fullSyncAt', now)
        syncStore.set((state) => ({ ...state, fullSyncAt: now }))
        return
      }
    }
  }

  /** The event, stock recipes and deacon list change rarely; fetch them every few minutes. */
  private async reference(force = false): Promise<void> {
    if (!force && Date.now() - this.lastReference < REFERENCE_EVERY_MS) return
    const role = authStore.get().session?.staff.role
    try {
      const event = await api<{ event: EventInfo }>('/event')
      await setMeta('event', event.event)
      const deacons = await api<{ deacons: Deacon[] }>('/deacons')
      await setMeta('deacons', deacons.deacons)
      if (role === 'lorry' || role === 'admin' || role === 'developer') {
        const stock = await api<{ items: StockItem[] }>('/stock')
        await setMeta('stock', stock.items)
      }
      this.lastReference = Date.now()
    } catch (error) {
      if (error instanceof ApiFailure && (error.status === 401 || error.status === 426)) throw error
    }
  }

  refreshReference(): void {
    this.lastReference = 0
    this.kick()
  }

  /**
   * The lorry flow: send now and wait up to `ms` for the server's answer (plan, section 5).
   * Resolves with the settled action, or null if there was no answer in time (offline).
   */
  flushAndWait(actionId: string, ms: number): Promise<OutboxItem | null> {
    return new Promise((resolve) => {
      let finished = false
      const done = (value: OutboxItem | null) => {
        if (finished) return
        finished = true
        clearTimeout(timeout)
        off()
        resolve(value)
      }
      const off = onSettled((item) => {
        if (item.id === actionId) done(item)
      })
      const timeout = setTimeout(() => done(null), ms)
      this.kick()
    })
  }
}

export const engine = new SyncEngine()

/** How old the phone's copy is, in seconds; sent with each handover (docs/decisions.md D36). */
export function copyAgeSeconds(): number {
  const { fullSyncAt } = syncStore.get()
  return fullSyncAt ? Math.max(0, Math.round((Date.now() - fullSyncAt) / 1000)) : 7 * 24 * 3600
}
