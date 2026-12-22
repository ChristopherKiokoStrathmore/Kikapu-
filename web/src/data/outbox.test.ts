import { beforeEach, describe, expect, it } from 'vitest'
import { db, KikapuDb, useDatabase } from './db'
import {
  applyServerRow,
  enqueue,
  markSending,
  nextBatch,
  recoverSending,
  relayPending,
  setOptimisticContext,
  settle,
  waitingCount,
} from './outbox'
import type { Household } from './types'

const at = '2026-12-25T07:00:00.000Z'
const options = { staffId: '5', at }

function serverHouse(patch: Partial<Household> = {}): Record<string, unknown> {
  return {
    id: 'h1',
    key: '+254712345678',
    key_type: 'phone',
    status: 'green',
    basket_size: 'standard',
    size: 1,
    surname_initial: 'W',
    display_name: 'Mary Wanjiru',
    collected: null,
    open_flags: [],
    blocked: false,
    people: [{ id: 'p1', household_id: 'h1', full_name: 'Mary Wanjiru', kind: 'adult' }],
    ...patch,
  }
}

const newHousehold = {
  id: 'h9',
  key_type: 'phone',
  key: '+254700000009',
  people: [{ id: 'p9', full_name: 'John Mutua', kind: 'adult' }],
}

beforeEach(() => {
  useDatabase(new KikapuDb(`outbox-${Math.random()}`))
  setOptimisticContext({ deviceLabel: 'Lorry 2', staffName: 'Kevin Otieno' })
})

describe('the outbox state machine', () => {
  it('saves a new household into the local tables at once, waiting to send', async () => {
    await enqueue('household.create', newHousehold, options)
    const house = await db.households.get('h9')
    expect(house?.status).toBe('green')
    expect(house?._pending).toHaveLength(1)
    expect(house?.nameTokens).toEqual(['john', 'mutua'])
    expect(await db.people.get('p9')).toMatchObject({ household_id: 'h9', name_norm: 'john mutua' })
    expect(await waitingCount()).toBe(1)
  })

  it('goes pending, sending, done; done keeps the change', async () => {
    const item = await enqueue('household.create', newHousehold, options)
    await markSending(await nextBatch(50))
    expect((await db.outbox.get(item.seq!))?.status).toBe('sending')
    await settle(item, 'done')
    const house = await db.households.get('h9')
    expect(house?._pending).toBeUndefined()
    expect(house?._server).toBeUndefined()
    expect((await db.outbox.get(item.seq!))?.status).toBe('done')
    expect(await waitingCount()).toBe(0)
  })

  it('removes a refused new household again', async () => {
    const item = await enqueue('household.create', newHousehold, options)
    await settle(item, 'rejected', { error: { code: 'key_taken', message: 'Already registered.' } })
    expect(await db.households.get('h9')).toBeUndefined()
    expect(await db.people.get('p9')).toBeUndefined()
    expect((await db.outbox.get(item.seq!))?.error?.code).toBe('key_taken')
  })

  it('puts a refused handover back to red with who, where and when', async () => {
    await applyServerRow('households', serverHouse())
    const item = await enqueue('handout.create', { household_id: 'h1', copy_age_seconds: 400 }, options)
    const waiting = await db.households.get('h1')
    expect(waiting?.status).toBe('red')
    expect(waiting?.collected).toMatchObject({ device: 'Lorry 2', waiting: true })
    await settle(item, 'conflict', {
      error: {
        code: 'already_collected',
        message: 'This household collected at 9:58 am at Lorry 1.',
        details: {
          household_id: 'h1',
          device: 'Lorry 1',
          staff_name: 'Kevin Otieno',
          at: '2026-12-25T06:58:00Z',
        },
      },
    })
    const house = await db.households.get('h1')
    expect(house?.status).toBe('red')
    expect(house?.collected).toMatchObject({ device: 'Lorry 1', staff: 'Kevin Otieno' })
    expect(house?._pending).toBeUndefined()
  })

  it('rolls a refused handover on an orange house back to orange', async () => {
    await applyServerRow(
      'households',
      serverHouse({ status: 'orange', blocked: true, open_flags: ['church_id'] }),
    )
    const item = await enqueue('handout.create', { household_id: 'h1' }, options)
    expect((await db.households.get('h1'))?.status).toBe('red')
    await settle(item, 'rejected', { error: { code: 'needs_deacon', message: 'Needs a deacon.' } })
    expect((await db.households.get('h1'))?.status).toBe('orange')
  })

  it('marks an accepted handover as no longer waiting', async () => {
    await applyServerRow('households', serverHouse())
    const item = await enqueue('handout.create', { household_id: 'h1' }, options)
    await settle(item, 'done')
    const house = await db.households.get('h1')
    expect(house?.status).toBe('red')
    expect(house?.collected?.waiting).toBe(false)
  })

  it('keeps a waiting change on top of a newer server copy, and rolls back to that copy', async () => {
    await applyServerRow('households', serverHouse())
    const item = await enqueue('handout.create', { household_id: 'h1' }, options)
    await applyServerRow('households', serverHouse({ display_name: 'Mary W. Wanjiru', size: 2 }))
    const rebased = await db.households.get('h1')
    expect(rebased?.status).toBe('red')
    expect(rebased?.display_name).toBe('Mary W. Wanjiru')
    expect(rebased?._server?.display_name).toBe('Mary W. Wanjiru')
    await settle(item, 'rejected', { error: { code: 'event_not_live', message: 'Not live.' } })
    const back = await db.households.get('h1')
    expect(back?.status).toBe('green')
    expect(back?.display_name).toBe('Mary W. Wanjiru')
  })

  it('adds a person to a house and the house count follows', async () => {
    await applyServerRow('households', serverHouse())
    await enqueue(
      'person.add',
      { id: 'p2', household_id: 'h1', full_name: 'Kevin Wanjiru', kind: 'youth' },
      options,
    )
    const house = await db.households.get('h1')
    expect(house?.people.map((p) => p.full_name)).toEqual(['Mary Wanjiru', 'Kevin Wanjiru'])
    expect(house?.size).toBe(2)
  })

  it('sends again what was sending when the app closed', async () => {
    const item = await enqueue('household.create', newHousehold, options)
    await markSending([item])
    await recoverSending()
    expect((await db.outbox.get(item.seq!))?.status).toBe('pending')
  })

  it('lays waiting actions on the tables again after the copy is cleared', async () => {
    await enqueue('household.create', newHousehold, options)
    await db.households.clear()
    await db.people.clear()
    await relayPending()
    expect(await db.households.get('h9')).toBeDefined()
    expect(await db.people.get('p9')).toBeDefined()
  })
})

describe('signing in to a different event', () => {
  it('holds back actions saved during the other event instead of sending them', async () => {
    const { holdBackOtherEvent } = await import('./outbox')
    const item = await enqueue('household.create', newHousehold, options)
    expect(await holdBackOtherEvent('Saved during a different food day, so it was not sent.')).toBe(1)
    const held = await db.outbox.get(item.seq!)
    expect(held?.status).toBe('rejected')
    expect(held?.error?.code).toBe('other_event')
    expect(await nextBatch(50)).toEqual([])
  })
})
