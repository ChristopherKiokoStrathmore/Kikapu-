import { useEffect, useMemo, useState } from 'react'
import { db } from '../data/db'
import { useLive } from '../data/hooks'
import type { StoredHousehold, StoredPerson } from '../data/types'
import { keyHash } from '../lib/hmac'
import { tryNormalisePhone } from '../lib/normalise'
import { SearchIndex, type Hit } from '../lib/search'

export interface SearchResult {
  hit: Hit
  house?: StoredHousehold
  person?: StoredPerson
}

/** The local index over this phone's copy, rebuilt whenever the copy changes. */
export function useSearch(query: string, keySecret: string | null = null, limit = 30): SearchResult[] {
  const houses = useLive(() => db.households.toArray(), [], [] as StoredHousehold[])
  const parked = useLive(() => db.people.filter((p) => !p.household_id).toArray(), [], [] as StoredPerson[])
  const index = useMemo(() => new SearchIndex().build(houses, parked), [houses, parked])
  const byId = useMemo(() => new Map(houses.map((h) => [h.id, h])), [houses])
  const peopleById = useMemo(() => new Map(parked.map((p) => [p.id, p])), [parked])
  const [hash, setHash] = useState<string | null>(null)
  useEffect(() => {
    let live = true
    const e164 = tryNormalisePhone(query)
    if (keySecret && e164 && typeof crypto !== 'undefined' && crypto.subtle) {
      void keyHash(keySecret, e164).then((value) => live && setHash(value))
    } else {
      setHash(null)
    }
    return () => {
      live = false
    }
  }, [query, keySecret])
  return useMemo(
    () =>
      index.search(query, { keyHashOfQuery: hash, limit }).map((hit) => {
        const house = hit.kind === 'household' ? byId.get(hit.id) : undefined
        const person = hit.kind === 'person' ? peopleById.get(hit.id) : undefined
        return { hit, ...(house ? { house } : {}), ...(person ? { person } : {}) }
      }),
    [index, query, hash, limit, byId, peopleById],
  )
}
