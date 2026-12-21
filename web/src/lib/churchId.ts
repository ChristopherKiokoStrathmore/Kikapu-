/**
 * Church IDs for families with no phone: the device short code and a counter, for example D1-017.
 * The phone keeps its own counter, and the server's next number wins when it is higher (a spare phone that took
 * over a label starts after the last one used).
 */
export interface ChurchIdResult {
  id: string
  next: number
}

export function nextChurchId(
  shortCode: string,
  localNext: number | null,
  serverNext: number | null,
): ChurchIdResult {
  const n = Math.max(1, localNext ?? 1, serverNext ?? 1)
  return { id: `${shortCode.toUpperCase()}-${String(n).padStart(3, '0')}`, next: n + 1 }
}
