import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setAuth } from './api'
import { db, getMeta, KikapuDb, useDatabase } from './db'
import { enqueue, setOptimisticContext } from './outbox'
import { authStore, type Session } from './session'
import { SyncEngine, syncStore } from './sync'

type Handler = (body: unknown, url: URL) => { status?: number; json: unknown } | Promise<never>

const session: Session = {
  token: 't',
  expiresAt: '2099-01-01T00:00:00Z',
  staff: {
    id: '5',
    code: 'D-01',
    name: 'Mary Wanjiru',
    role: 'desk',
    is_named_deacon: false,
    own_household_id: null,
  },
  device: { id: 'dev-1', label: 'Desk 1', short_code: 'D1' },
  keySecret: null,
  signedInAt: 0,
}

const reference: Record<string, Handler> = {
  '/event': () => ({ json: { event: { id: 'e', name: 'Food day', settings: {} } } }),
  '/deacons': () => ({ json: { deacons: [] } }),
  '/stock': () => ({ json: { items: [] } }),
}

let calls: Array<{ path: string; body: unknown }> = []

function serve(routes: Record<string, Handler>) {
  calls = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string, init?: RequestInit) => {
      const url = new URL(input, 'http://phone.test')
      const path = url.pathname.replace('/api/v1', '')
      const body = init?.body ? JSON.parse(String(init.body)) : null
      calls.push({ path, body })
      const handler = routes[path] ?? reference[path]
      if (!handler)
        return new Response('{}', { status: 404, headers: { 'Content-Type': 'application/json' } })
      const result = await handler(body, url)
      return new Response(JSON.stringify(result.json), {
        status: result.status ?? 200,
        headers: { 'Content-Type': 'application/json' },
      })
    }),
  )
}

const emptyPage = { json: { cursor: 0, more: false, changes: [], board: {} } }
const household = (id: string, key: string) => ({
  id,
  key_type: 'phone',
  key,
  people: [{ id: `${id}-p`, full_name: 'John Mutua', kind: 'adult' }],
})

let engine: SyncEngine

beforeEach(async () => {
  useDatabase(new KikapuDb(`sync-${Math.random()}`))
  setOptimisticContext({ deviceLabel: 'Desk 1', staffName: 'Mary Wanjiru' })
  setAuth({ token: 't', deviceId: 'dev-1' })
  authStore.set({ ready: true, session, locked: false, persisted: null, reason: null })
  engine = new SyncEngine()
  vi.spyOn(engine, 'kick').mockImplementation(() => undefined)
  await engine.start()
})

afterEach(() => {
  engine.stop()
  vi.unstubAllGlobals()
})

describe('the sync engine', () => {
  it('sends waiting actions in seq order, settles each, then pulls the feed', async () => {
    const a = await enqueue('household.create', household('h1', '+254700000001'), { staffId: '5', at: 'x' })
    const b = await enqueue('household.create', household('h2', '+254700000002'), { staffId: '5', at: 'x' })
    const c = await enqueue('handout.create', { household_id: 'h1' }, { staffId: '5', at: 'x' })
    serve({
      '/actions': () => ({
        json: {
          results: [
            { id: a.id, status: 'applied', flags: [] },
            { id: b.id, status: 'rejected', error: { code: 'key_taken', message: 'Taken.' } },
            {
              id: c.id,
              status: 'conflict',
              error: { code: 'already_collected', message: 'Collected.', details: {} },
            },
          ],
        },
      }),
      '/sync': () => ({
        json: {
          cursor: 7,
          more: false,
          changes: [
            {
              id: 7,
              entity: 'household',
              entity_id: 'h3',
              op: 'upsert',
              data: {
                id: 'h3',
                key: '+254700000003',
                key_type: 'phone',
                status: 'green',
                display_name: 'Grace Kamau',
                people: [],
                open_flags: [],
              },
            },
          ],
          board: { packs_left: 40 },
        },
      }),
    })
    await engine.cycle()
    const sent = calls.find((call) => call.path === '/actions')?.body as {
      actions: Array<{ id: string; seq: number }>
    }
    expect(sent.actions.map((x) => x.id)).toEqual([a.id, b.id, c.id])
    expect(sent.actions.map((x) => x.seq)).toEqual([1, 2, 3])
    const statuses = (await db.outbox.orderBy('seq').toArray()).map((item) => item.status)
    expect(statuses).toEqual(['done', 'rejected', 'conflict'])
    expect(await db.households.get('h2')).toBeUndefined()
    expect(await db.households.get('h3')).toMatchObject({ display_name: 'Grace Kamau' })
    expect(await getMeta('cursor')).toBe(7)
    expect(syncStore.get().online).toBe(true)
    expect(syncStore.get().fullSyncAt).not.toBeNull()
  })

  it('puts the batch back when there is no signal', async () => {
    await enqueue('household.create', household('h1', '+254700000001'), { staffId: '5', at: 'x' })
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Promise.reject(new TypeError('Failed to fetch'))),
    )
    await engine.cycle()
    expect((await db.outbox.toArray())[0]?.status).toBe('pending')
    expect(syncStore.get().online).toBe(false)
  })

  it('sends again what the server could not process yet', async () => {
    const a = await enqueue('household.create', household('h1', '+254700000001'), { staffId: '5', at: 'x' })
    const b = await enqueue('household.create', household('h2', '+254700000002'), { staffId: '5', at: 'x' })
    serve({
      '/actions': () => ({
        json: {
          results: [
            { id: a.id, status: 'applied' },
            { id: b.id, status: 'error', retry: true, error: { code: 'not_processed', message: 'Later.' } },
          ],
        },
      }),
      '/sync': () => emptyPage,
    })
    await engine.cycle()
    const items = await db.outbox.orderBy('seq').toArray()
    expect(items.map((item) => item.status)).toEqual(['done', 'pending'])
    expect(calls.some((call) => call.path === '/sync')).toBe(false)
  })

  it('keeps the outbox and asks for a sign-in after a 401', async () => {
    await enqueue('household.create', household('h1', '+254700000001'), { staffId: '5', at: 'x' })
    serve({
      '/actions': () => ({ status: 401, json: { error: { code: 'token_expired', message: 'Expired.' } } }),
    })
    await engine.cycle()
    expect((await db.outbox.toArray())[0]?.status).toBe('pending')
    expect(authStore.get().session?.token).toBeNull()
    expect(authStore.get().reason).toBe('expired')
  })

  it('starts again from a full snapshot when the server says reset', async () => {
    await db.households.put({
      id: 'old',
      key: '+254700000009',
      key_type: 'phone',
      status: 'green',
      basket_size: 'standard',
      size: 1,
      surname_initial: 'O',
      display_name: 'Old Copy',
      open_flags: [],
      blocked: false,
      people: [],
    })
    await db.meta.put({ k: 'cursor', v: 99 })
    const since: string[] = []
    serve({
      '/sync': (_body, url) => {
        since.push(url.searchParams.get('since') ?? '')
        return url.searchParams.get('since') === '0'
          ? { json: { cursor: 3, more: false, changes: [] } }
          : { json: { cursor: 3, more: false, reset: true, changes: [] } }
      },
    })
    await engine.cycle()
    expect(since).toEqual(['99', '0'])
    expect(await db.households.get('old')).toBeUndefined()
    expect(await getMeta('cursor')).toBe(3)
  })
})
