/**
 * The local search index (brief 9): phone digits, church IDs and name tokens, with an edit-distance pass so
 * "Kiris" still finds Chris (docs/decisions.md D34). Built in memory from Dexie; 2,000 people in well under 50 ms.
 */
import { digitsOnly, isChurchId, nameTokens, tryNormalisePhone } from './normalise'

export interface IndexPerson {
  id: string
  full_name: string
  phone?: string | null
  household_id?: string | null
}

export interface IndexHouse {
  id: string
  display_name: string
  key: string
  key_type: string
  key_hash?: string | null
  merged_into?: string | null
  people: IndexPerson[]
}

export type HitKind = 'household' | 'person'
export type HitReason = 'phone' | 'church_id' | 'name' | 'fuzzy'

export interface Hit {
  kind: HitKind
  id: string
  score: number
  reason: HitReason
}

interface PhoneEntry {
  ref: string
  /** Every digit of the number, for example 254712345678, or only the last 3 when the key is masked. */
  digits: string
  /** 0712345678 for a Kenyan number, so typing from the start matches too. Empty when masked. */
  national: string
  /** The lorry's copy: *****678. */
  masked: boolean
}

const ref = (kind: HitKind, id: string) => `${kind === 'household' ? 'h' : 'p'}:${id}`

function phoneEntry(target: string, phone: string): PhoneEntry {
  if (phone.startsWith('*')) return { ref: target, digits: digitsOnly(phone), national: '', masked: true }
  const digits = digitsOnly(phone)
  const national = phone.startsWith('+254') ? `0${digits.slice(3)}` : ''
  return { ref: target, digits, national, masked: false }
}

/** Optimal string alignment distance, giving up once it is certainly above max. */
export function editDistance(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1
  let prevPrev: number[] = []
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i)
  for (let i = 1; i <= a.length; i += 1) {
    const current = [i]
    let rowMin = i
    for (let j = 1; j <= b.length; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1
      let value = Math.min(prev[j]! + 1, current[j - 1]! + 1, prev[j - 1]! + cost)
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        value = Math.min(value, prevPrev[j - 2]! + 1)
      }
      current[j] = value
      rowMin = Math.min(rowMin, value)
    }
    if (rowMin > max) return max + 1
    prevPrev = prev
    prev = current
  }
  return prev[b.length]!
}

export class SearchIndex {
  private tokens = new Map<string, Set<string>>()
  private sortedTokens: string[] = []
  private phones: PhoneEntry[] = []
  private hashes = new Map<string, string>()
  private exactKeys = new Map<string, string>()
  size = 0

  build(houses: IndexHouse[], parked: IndexPerson[] = []): this {
    this.tokens.clear()
    this.phones = []
    this.hashes.clear()
    this.exactKeys.clear()
    const add = (token: string, target: string) => {
      let set = this.tokens.get(token)
      if (!set) {
        set = new Set()
        this.tokens.set(token, set)
      }
      set.add(target)
    }
    for (const house of houses) {
      if (house.merged_into) continue
      const target = ref('household', house.id)
      for (const token of nameTokens(house.display_name)) add(token, target)
      for (const person of house.people) {
        for (const token of nameTokens(person.full_name)) add(token, target)
        if (person.phone) this.phones.push(phoneEntry(target, person.phone))
      }
      if (house.key) {
        this.exactKeys.set(house.key.toUpperCase(), target)
        if (house.key_type === 'phone') this.phones.push(phoneEntry(target, house.key))
      }
      if (house.key_hash) this.hashes.set(house.key_hash, target)
    }
    for (const person of parked) {
      const target = ref('person', person.id)
      for (const token of nameTokens(person.full_name)) add(token, target)
      if (person.phone) this.phones.push(phoneEntry(target, person.phone))
    }
    this.sortedTokens = [...this.tokens.keys()].sort()
    this.size = houses.length + parked.length
    return this
  }

  /** keyHashOfQuery: the lorry's HMAC of the typed number, when the query is a whole phone number. */
  search(query: string, options: { keyHashOfQuery?: string | null; limit?: number } = {}): Hit[] {
    const limit = options.limit ?? 30
    const text = query.trim()
    if (!text) return []
    const scores = new Map<string, { score: number; reason: HitReason }>()
    const bump = (target: string, score: number, reason: HitReason) => {
      const current = scores.get(target)
      if (!current || current.score < score) scores.set(target, { score, reason })
    }

    const upper = text.toUpperCase()
    if (isChurchId(upper)) {
      const target = this.exactKeys.get(upper)
      if (target) bump(target, 100, 'church_id')
    }

    const hasLetters = /\p{L}/u.test(text)
    const digits = digitsOnly(text)
    if (!hasLetters && digits.length >= 3) {
      const e164 = tryNormalisePhone(text)
      if (e164) {
        const exact = this.exactKeys.get(e164)
        if (exact) bump(exact, 90, 'phone')
      }
      if (options.keyHashOfQuery) {
        const hashed = this.hashes.get(options.keyHashOfQuery)
        if (hashed) bump(hashed, 90, 'phone')
      }
      for (const entry of this.phones) {
        if (entry.masked) {
          // A masked key keeps only its last 3 digits (D25). With the event secret a whole number is matched by
          // its hash above; without it, every house ending in the same 3 digits is shown, confirmed by name.
          // Typing from the start (07...) is a prefix, not an ending, so it matches nothing here.
          const typingFromStart = digits.startsWith('0') && !e164
          if (!typingFromStart && !options.keyHashOfQuery && digits.endsWith(entry.digits)) {
            bump(entry.ref, 30 + entry.digits.length, 'phone')
          }
          continue
        }
        if (
          entry.national &&
          digits.startsWith('0') &&
          digits.length >= 4 &&
          entry.national.startsWith(digits)
        ) {
          bump(entry.ref, 50 + digits.length, 'phone')
        } else if (entry.digits.endsWith(digits)) {
          bump(entry.ref, 40 + digits.length, 'phone')
        }
      }
    }

    if (hasLetters) {
      const queryTokens = nameTokens(text)
      let combined: Map<string, number> | null = null
      let usedFuzzy = false
      for (const token of queryTokens) {
        const matches = this.matchToken(token)
        if (matches.fuzzy) usedFuzzy = true
        const next = new Map<string, number>()
        for (const [target, score] of matches.hits) {
          if (combined === null) next.set(target, score)
          else if (combined.has(target)) next.set(target, combined.get(target)! + score)
        }
        combined = next
        if (combined.size === 0) break
      }
      for (const [target, score] of combined ?? []) bump(target, score, usedFuzzy ? 'fuzzy' : 'name')
    }

    return [...scores.entries()]
      .sort((a, b) => b[1].score - a[1].score || a[0].localeCompare(b[0]))
      .slice(0, limit)
      .map(([target, { score, reason }]) => ({
        kind: target.startsWith('h:') ? ('household' as const) : ('person' as const),
        id: target.slice(2),
        score,
        reason,
      }))
  }

  private matchToken(token: string): { hits: Map<string, number>; fuzzy: boolean } {
    const hits = new Map<string, number>()
    const give = (word: string, score: number) => {
      for (const target of this.tokens.get(word) ?? [])
        hits.set(target, Math.max(hits.get(target) ?? 0, score))
    }
    let index = lowerBound(this.sortedTokens, token)
    while (index < this.sortedTokens.length && this.sortedTokens[index]!.startsWith(token)) {
      const word = this.sortedTokens[index]!
      give(word, word === token ? 3 : 2)
      index += 1
    }
    if (hits.size > 0 || token.length < 4) return { hits, fuzzy: false }
    const max = token.length >= 5 ? 2 : 1
    for (const word of this.sortedTokens) {
      if (Math.abs(word.length - token.length) > max) continue
      if (editDistance(token, word, max) <= max) give(word, 1)
    }
    return { hits, fuzzy: true }
  }
}

function lowerBound(sorted: string[], value: string): number {
  let low = 0
  let high = sorted.length
  while (low < high) {
    const mid = (low + high) >>> 1
    if (sorted[mid]! < value) low = mid + 1
    else high = mid
  }
  return low
}
