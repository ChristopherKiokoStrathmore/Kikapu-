/** React bindings: live Dexie queries and the small stores. */
import { liveQuery } from 'dexie'
import { useEffect, useState, useSyncExternalStore } from 'react'
import { db, getMeta } from './db'
import type { Store } from './store'

export function useStore<T>(store: Store<T>): T {
  return useSyncExternalStore(store.subscribe, store.get, store.get)
}

/** Re-runs the query whenever the tables it reads change. */
export function useLive<T>(query: () => Promise<T> | T, deps: unknown[], initial: T): T {
  const [value, setValue] = useState<T>(initial)
  useEffect(() => {
    const subscription = liveQuery(query).subscribe({
      next: (result) => setValue(result),
      error: (error) => console.error('Live query failed', error),
    })
    return () => subscription.unsubscribe()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps)
  return value
}

export function useMeta<T>(key: string, fallback: T): T {
  return useLive(async () => (await getMeta<T>(key)) ?? fallback, [key], fallback)
}

export function useWaitingCount(): number {
  return useLive(() => db.outbox.where('status').anyOf(['pending', 'sending']).count(), [], 0)
}

export function useNow(intervalMs = 15_000): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), intervalMs)
    return () => clearInterval(timer)
  }, [intervalMs])
  return now
}
