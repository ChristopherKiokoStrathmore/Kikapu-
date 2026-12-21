/**
 * Device clock offset = server time minus local time at the response, smoothed (brief 9).
 * Action times are stored as device time plus offset; the server keeps its own received_at as the record.
 */
export const OFFSET_JUMP_MS = 60_000
export const OFFSET_ALPHA = 0.3

/** Django sends microseconds; trim to milliseconds so every browser parses it. */
export function parseServerTime(value: string): number | null {
  const trimmed = value.replace(/(\.\d{3})\d+/, '$1')
  const ms = Date.parse(trimmed)
  return Number.isNaN(ms) ? null : ms
}

export function offsetSample(serverTime: string, localAtResponse: number): number | null {
  const server = parseServerTime(serverTime)
  return server === null ? null : server - localAtResponse
}

/** A big jump (the phone's clock was changed) is taken at once; small noise is smoothed. */
export function smoothOffset(previous: number | null, sample: number, alpha = OFFSET_ALPHA): number {
  if (previous === null || Math.abs(sample - previous) > OFFSET_JUMP_MS) return Math.round(sample)
  return Math.round(previous + alpha * (sample - previous))
}

let currentOffset = 0

export function setClockOffset(offset: number): void {
  currentOffset = offset
}

export function clockOffset(): number {
  return currentOffset
}

export function correctedNow(local: number = Date.now()): number {
  return local + currentOffset
}

export function correctedIso(local: number = Date.now()): string {
  return new Date(correctedNow(local)).toISOString()
}
