/**
 * Optimistic changes (brief 9). Every outbox action is laid on top of the server's copy of the rows it touches.
 * Each row keeps the server's copy (_server) and the ids of the actions laid on it (_pending), so:
 *   - a newer server copy arriving from /sync is re-based: the pending actions are laid on it again;
 *   - a refused action is rolled back by rebuilding the row from _server and the actions still pending.
 */
import type { Table } from 'dexie'
import { nameTokens, normaliseName, surnameInitial } from '../lib/normalise'
import { db } from './db'
import type {
  Flag,
  Guest,
  Household,
  OutboxItem,
  Person,
  StoredFlag,
  StoredGuest,
  StoredHousehold,
  StoredPerson,
  Touch,
} from './types'

export type TableName = Touch['table']
export type AnyRow = StoredHousehold | StoredPerson | StoredGuest | StoredFlag

export interface OptimisticContext {
  deviceLabel: string
  staffName: string
}

type Payload = Record<string, unknown>

const str = (value: unknown): string =>
  typeof value === 'string' ? value : value == null ? '' : String(value)

export function table(name: TableName): Table<AnyRow, string> {
  const tables = { households: db.households, people: db.people, guests: db.guests, flags: db.flags }
  return tables[name] as unknown as Table<AnyRow, string>
}

export function stripMeta<T extends object>(row: T & { _server?: unknown; _pending?: unknown }): T {
  const { _server: _s, _pending: _p, ...rest } = row
  return rest as unknown as T
}

export function withTokens(house: Household): Household {
  const tokens = new Set<string>(nameTokens(house.display_name))
  for (const person of house.people ?? []) nameTokens(person.full_name).forEach((t) => tokens.add(t))
  return { ...house, nameTokens: [...tokens] }
}

function newPerson(
  data: Payload,
  householdId: string | null,
  item: OutboxItem,
  ctx: OptimisticContext,
): Person {
  return {
    id: str(data.id),
    household_id: householdId,
    full_name: str(data.full_name).trim(),
    name_norm: normaliseName(str(data.full_name)),
    phone: (data.phone as string | null | undefined) ?? null,
    kind: (data.kind as Person['kind']) ?? 'adult',
    parent1_name: str(data.parent1_name),
    parent2_name: str(data.parent2_name),
    parent1_phone: (data.parent1_phone as string | null | undefined) ?? null,
    parent2_phone: (data.parent2_phone as string | null | undefined) ?? null,
    parents_elsewhere: Boolean(data.parents_elsewhere),
    created_at: item.at,
    device_label: ctx.deviceLabel,
  }
}

/** The rows an action touches, decided when it is first applied. */
export function touchesOf(item: OutboxItem): Touch[] {
  const p = item.payload
  switch (item.type) {
    case 'household.create': {
      const people = Array.isArray(p.people) ? (p.people as Payload[]) : []
      return [
        { table: 'households', id: str(p.id) },
        ...people.map((person) => ({ table: 'people' as const, id: str(person.id) })),
      ]
    }
    case 'person.add': {
      const touches: Touch[] = [{ table: 'people', id: str(p.id) }]
      if (p.household_id) touches.push({ table: 'households', id: str(p.household_id) })
      return touches
    }
    case 'handout.create':
      if (p.household_id) return [{ table: 'households', id: str(p.household_id) }]
      if (p.guest_id) return [{ table: 'guests', id: str(p.guest_id) }]
      return []
    case 'household.confirm_size':
      return [{ table: 'households', id: str(p.household_id) }]
    case 'flag.resolve':
      return [{ table: 'flags', id: str(p.flag_id) }]
    case 'guest.create':
      return [{ table: 'guests', id: str(p.id) }]
    case 'guest.mark_left':
      return [{ table: 'guests', id: str(p.guest_id) }]
    default:
      return []
  }
}

/** One action's effect on one row. Pure: the same action on the same row gives the same result. */
export function mutate(
  name: TableName,
  id: string,
  row: AnyRow | undefined,
  item: OutboxItem,
  ctx: OptimisticContext,
): AnyRow | undefined {
  const p = item.payload
  switch (item.type) {
    case 'household.create': {
      if (name === 'households') {
        if (row) return row
        const people = (Array.isArray(p.people) ? (p.people as Payload[]) : []).map((person) =>
          newPerson(person, str(p.id), item, ctx),
        )
        const first = people[0]?.full_name ?? ''
        const keyType = p.key_type === 'church_id' ? 'church_id' : 'phone'
        return withTokens({
          id: str(p.id),
          key: str(p.key),
          key_type: keyType,
          // The server decides the colour; a church ID always needs a deacon, so show that straight away.
          status: keyType === 'church_id' ? 'orange' : 'green',
          basket_size: 'standard',
          size: people.length,
          surname_initial: surnameInitial(first),
          display_name: first,
          collected: null,
          open_flags: keyType === 'church_id' ? ['church_id'] : [],
          blocked: keyType === 'church_id',
          registered_at: item.at,
          device_label: ctx.deviceLabel,
          people,
        }) as StoredHousehold
      }
      if (name === 'people') {
        if (row) return row
        const data = (Array.isArray(p.people) ? (p.people as Payload[]) : []).find((x) => str(x.id) === id)
        return data ? (newPerson(data, str(p.id), item, ctx) as StoredPerson) : undefined
      }
      return row
    }
    case 'person.add': {
      if (name === 'people')
        return row ?? (newPerson(p, (p.household_id as string) ?? null, item, ctx) as StoredPerson)
      if (name === 'households' && row) {
        const house = row as StoredHousehold
        if (house.people.some((person) => person.id === str(p.id))) return house
        const person = newPerson(p, house.id, item, ctx)
        const people = [...house.people, person]
        return withTokens({ ...house, people, size: people.length })
      }
      return row
    }
    case 'handout.create': {
      if (name === 'households' && row) {
        const house = row as StoredHousehold
        if (house.status === 'red' && !house.collected?.waiting) return house
        return {
          ...house,
          status: 'red',
          collected_at: item.at,
          collected: {
            handout_id: item.id,
            device: ctx.deviceLabel,
            staff: ctx.staffName,
            at: item.at,
            vouched_by: null,
            waiting: true,
          },
        }
      }
      if (name === 'guests' && row)
        return { ...(row as StoredGuest), served_at: (row as Guest).served_at ?? item.at }
      return row
    }
    case 'household.confirm_size': {
      if (name === 'households' && row) {
        const size = p.basket_size === 'large' ? 'large' : 'standard'
        return { ...(row as StoredHousehold), basket_size: size, size_confirmed: true }
      }
      return row
    }
    case 'flag.resolve': {
      if (name === 'flags' && row) {
        return {
          ...(row as StoredFlag),
          status: 'resolved',
          resolution: p.resolution as Flag['resolution'],
          reason: str(p.reason),
        }
      }
      return row
    }
    case 'guest.create': {
      if (name === 'guests') {
        if (row) return row
        return {
          id: str(p.id),
          slip_number: Number(p.slip_number),
          name: str(p.name),
          area: str(p.area),
          phone: (p.phone as string | null | undefined) || null,
          sms_consent: (p.sms_consent as boolean | null | undefined) ?? null,
          registered_at: item.at,
          served_at: null,
          left_at: null,
          device_label: ctx.deviceLabel,
        } as StoredGuest
      }
      return row
    }
    case 'guest.mark_left': {
      if (name === 'guests' && row)
        return { ...(row as StoredGuest), left_at: (row as Guest).left_at ?? item.at }
      return row
    }
    default:
      return row
  }
}
