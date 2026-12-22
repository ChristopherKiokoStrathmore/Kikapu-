/** The records the API sends through /sync (the payload functions in api/apps), as stored on the phone. */

export type Role = 'desk' | 'lorry' | 'gate' | 'admin' | 'developer'
export type HouseStatus = 'grey' | 'green' | 'red' | 'orange'
export type BasketSize = 'standard' | 'large'
export type PersonKind = 'adult' | 'youth' | 'child'
export type FlagType =
  | 'near_match'
  | 'possible_duplicate'
  | 'parked_youth'
  | 'large_size'
  | 'church_id'
  | 'shared_phone'
  | 'offline_conflict'
export type Resolution = 'confirmed' | 'merged' | 'vouched' | 'rejected' | 'auto'

/** Bookkeeping for optimistic changes: the server's copy, and the outbox actions laid on top of it. */
export interface Pending<T> {
  _server?: T | null
  _pending?: string[]
}

export interface Person {
  id: string
  household_id: string | null
  full_name: string
  name_norm?: string
  phone?: string | null
  kind: PersonKind
  parent1_name?: string
  parent2_name?: string
  parent1_phone?: string | null
  parent2_phone?: string | null
  parents_elsewhere?: boolean
  created_at?: string | null
  device_label?: string | null
}

export interface Collected {
  handout_id: string
  device: string | null
  staff: string | null
  at: string | null
  vouched_by?: string | null
  /** Set on this phone until the server confirms the handover. */
  waiting?: boolean
}

export interface Household {
  id: string
  key: string
  key_type: 'phone' | 'church_id'
  key_hash?: string | null
  status: HouseStatus
  basket_size: BasketSize
  size: number
  size_confirmed?: boolean
  surname_initial: string
  display_name: string
  shares_phone_with?: string | null
  merged_into?: string | null
  collected_at?: string | null
  collected?: Collected | null
  open_flags: FlagType[]
  blocked: boolean
  registered_at?: string | null
  device_label?: string | null
  people: Person[]
  nameTokens?: string[]
}

export interface Flag {
  id: string
  type: FlagType
  status: 'open' | 'resolved'
  household_id: string | null
  person_id: string | null
  household_name?: string | null
  person_name?: string | null
  details: Record<string, unknown>
  resolution?: Resolution | '' | null
  reason?: string
  resolved_by?: string | null
  resolved_at?: string | null
  created_at?: string | null
}

export interface Guest {
  id: string
  slip_number: number
  name?: string
  area?: string
  phone?: string | null
  sms_consent?: boolean | null
  registered_at?: string | null
  served_at?: string | null
  left_at?: string | null
  device_label?: string | null
}

export interface StockItem {
  id: number
  name: string
  unit: string
  sort_order?: number
  recipe: { standard: number; large: number; guest: number }
}

export interface SurnameRange {
  device_label: string
  from: string
  to: string
}

export interface EventSettings {
  large_cutoff: number
  surname_split: SurnameRange[]
  idle_lock_minutes: number
  min_app_version: string
  warn_minutes: number
  warn_floor: number
  close_rule: string
  count_children: boolean
  church_name: string
  [key: string]: unknown
}

export interface EventInfo {
  id: string
  name: string
  date: string
  status: 'setup' | 'live' | 'closed'
  phase: number
  phase_name: string
  handout_started_at: string | null
  locked: boolean
  gate_closed_at: string | null
  serving_up_to: number | null
  settings: EventSettings
  /** Practice mode (D66): true when this is the practice twin of the real event. */
  practice?: boolean
  home_event_id?: string
}

export interface Board {
  phase?: number
  status?: string
  locked?: boolean
  gate?: 'open' | 'warn' | 'closed'
  serving_up_to?: number | null
  packs_left?: number
  people_in_pen?: number
  margin?: number
  warn_threshold?: number
  serve_rate_per_min?: number
  stock_known?: boolean
  registered?: number
  served?: number
}

export interface Staff {
  id: string
  code: string
  name: string
  role: Role
  is_named_deacon: boolean
  /** New or reset staff: the app shows "Choose your PIN" before anything else. */
  must_change_pin?: boolean
  own_household_id: string | null
}

export interface Device {
  id: string
  label: string
  short_code: string
}

export interface Deacon {
  id: string
  name: string
}

export interface ApiErrorBody {
  code: string
  message: string
  details?: Record<string, unknown>
}

export type ActionType =
  | 'household.create'
  | 'person.add'
  | 'flag.resolve'
  | 'household.confirm_size'
  | 'handout.create'
  | 'handout.void'
  | 'guest.create'
  | 'guest.mark_left'
  | 'stock.count'
  | 'paper.catchup'
  | 'gate.close'

export type OutboxStatus = 'pending' | 'sending' | 'done' | 'rejected' | 'conflict'

export interface Touch {
  table: 'households' | 'people' | 'guests' | 'flags'
  id: string
}

export interface OutboxItem {
  seq?: number
  id: string
  type: ActionType
  payload: Record<string, unknown>
  at: string
  staff_id: string
  /** The event the action was made in; the server files it there (practice mode, D66). */
  event_id?: string
  status: OutboxStatus
  touched: Touch[]
  created: number
  settled?: number
  error?: ApiErrorBody | null
  result?: Record<string, unknown> | null
}

export type StoredHousehold = Household & Pending<Household>
export type StoredPerson = Person & Pending<Person>
export type StoredGuest = Guest & Pending<Guest>
export type StoredFlag = Flag & Pending<Flag>
