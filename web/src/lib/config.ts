export const APP_VERSION: string = __APP_VERSION__
/** The API origin without a trailing slash. Empty means same origin (the Vite proxy in development). */
export const API_ORIGIN = (import.meta.env.VITE_API_URL ?? '').replace(/\/+$/, '')
export const API_BASE = `${API_ORIGIN}/api/v1`

export const POLL_MS = 5_000
/** A copy older than this shows the amber "copy is N min old" button (brief 9). */
export const STALE_MS = 120_000
/** The badge shows the age of the last sync once it is older than this. */
export const SHOW_AGE_MS = 30_000
export const BATCH_SIZE = 50
export const PAGE_SIZE = 500
/** The lorry waits this long for a refusal before confirming a handover (plan, section 5). */
export const HANDOVER_WAIT_MS = 3_000
