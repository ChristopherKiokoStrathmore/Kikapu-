/** Saving an action: to the outbox with the signed-in staff and the corrected clock, then sent at once. */
import { correctedIso } from '../lib/clock'
import { HANDOVER_WAIT_MS } from '../lib/config'
import { enqueue } from './outbox'
import { authStore } from './session'
import { engine } from './sync'
import type { ActionType, OutboxItem } from './types'

export async function act(
  type: ActionType,
  payload: Record<string, unknown>,
  id?: string,
): Promise<OutboxItem> {
  const session = authStore.get().session
  if (!session) throw new Error('Not signed in')
  return enqueue(type, payload, { staffId: session.staff.id, at: correctedIso(), ...(id ? { id } : {}) })
}

/** Saves, sends now and waits a moment for the server's answer. settled is null when there was no answer. */
export async function actAndWait(
  type: ActionType,
  payload: Record<string, unknown>,
  ms: number = HANDOVER_WAIT_MS,
): Promise<{ item: OutboxItem; settled: OutboxItem | null }> {
  const item = await act(type, payload)
  const settled = await engine.flushAndWait(item.id, ms)
  return { item, settled }
}
