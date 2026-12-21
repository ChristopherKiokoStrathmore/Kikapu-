/** The phone's own copy (brief 9): the role's snapshot from /sync, the outbox and a few settings. */
import Dexie, { type Table } from 'dexie'
import type { OutboxItem, StoredFlag, StoredGuest, StoredHousehold, StoredPerson } from './types'

export interface MetaRow {
  k: string
  v: unknown
}

export class KikapuDb extends Dexie {
  households!: Table<StoredHousehold, string>
  people!: Table<StoredPerson, string>
  guests!: Table<StoredGuest, string>
  flags!: Table<StoredFlag, string>
  outbox!: Table<OutboxItem, number>
  meta!: Table<MetaRow, string>

  constructor(name = 'kikapu') {
    super(name)
    // guests.slip_number is indexed but not unique here: a slip refused as taken must not stop the server's
    // copy of that slip from arriving (docs/decisions.md D50).
    this.version(1).stores({
      households: 'id, key, key_hash, status, surname_initial, *nameTokens',
      people: 'id, household_id, name_norm, phone',
      guests: 'id, slip_number, served_at',
      flags: 'id, type, status, household_id',
      outbox: '++seq, &id, type, status',
      meta: 'k',
    })
  }
}

export let db = new KikapuDb()

/** Tests use a fresh database each time. */
export function useDatabase(next: KikapuDb): void {
  db = next
}

export const DATA_TABLES = ['households', 'people', 'guests', 'flags'] as const

export async function getMeta<T>(key: string): Promise<T | undefined> {
  const row = await db.meta.get(key)
  return row?.v as T | undefined
}

export async function setMeta(key: string, value: unknown): Promise<void> {
  await db.meta.put({ k: key, v: value })
}

export async function deleteMeta(key: string): Promise<void> {
  await db.meta.delete(key)
}

/** Clears the role's snapshot and cursor. The outbox is never cleared here. */
export async function clearSnapshot(): Promise<void> {
  await db.transaction('rw', [db.households, db.people, db.guests, db.flags, db.meta], async () => {
    await Promise.all([db.households.clear(), db.people.clear(), db.guests.clear(), db.flags.clear()])
    await Promise.all(['cursor', 'fullSyncAt', 'board'].map((k) => db.meta.delete(k)))
  })
}
