/** Exponential backoff with full jitter, from 1 second up to 30 seconds (brief 9). */
export const BACKOFF_BASE_MS = 1_000
export const BACKOFF_CAP_MS = 30_000
/** Never retry sooner than this, so a run of failures cannot spin. */
export const BACKOFF_FLOOR_MS = 250

export function backoffCeiling(attempt: number): number {
  return Math.min(BACKOFF_CAP_MS, BACKOFF_BASE_MS * 2 ** Math.max(0, Math.min(attempt, 16)))
}

export function backoffDelay(attempt: number, random: () => number = Math.random): number {
  return Math.max(BACKOFF_FLOOR_MS, Math.floor(random() * backoffCeiling(attempt)))
}
