/**
 * Sign-in, the idle lock and the local PIN verifier (brief 7.1 and 9).
 * The sign-in token lasts until the end of the event day. Five wrong PINs on the idle lock wipe the token but keep
 * the outbox, so nothing waiting to send is lost.
 */
import { copy } from '../copy/en-GB'
import { nextChurchId } from '../lib/churchId'
import { requestPersistence } from '../lib/device'
import { tryNormalisePhone } from '../lib/normalise'
import { afterWrongPin, checkPin, makeVerifier, MAX_LOCAL_TRIES, type PinVerifier } from '../lib/pinVerifier'
import { uuid7 } from '../lib/uuid7'
import { api, setAuth } from './api'
import { clearSnapshot, db, deleteMeta, getMeta, setMeta } from './db'
import { holdBackOtherEvent, holdBackOutside, relayPending, setOptimisticContext } from './outbox'
import { signInResponse } from './schemas'
import { createStore } from './store'
import type { Device, EventInfo, Staff } from './types'

export interface Session {
  /** Null once signed out, expired or wiped: the phone then needs a full sign-in. */
  token: string | null
  expiresAt: string
  staff: Staff
  device: Device
  keySecret: string | null
  signedInAt: number
}

export interface AuthState {
  ready: boolean
  session: Session | null
  locked: boolean
  persisted: boolean | null
  /** Why the phone is asking for a full sign-in, if it is. */
  reason: 'expired' | 'wiped' | 'signed_out' | null
}

export const authStore = createStore<AuthState>({
  ready: false,
  session: null,
  locked: false,
  persisted: null,
  reason: null,
})

function activate(session: Session | null): void {
  setAuth(session?.token ? { token: session.token, deviceId: session.device.id } : null)
  if (session) setOptimisticContext({ deviceLabel: session.device.label, staffName: session.staff.name })
}

export function signedIn(): boolean {
  return Boolean(authStore.get().session?.token)
}

export async function loadSession(): Promise<void> {
  let session = (await getMeta<Session>('session')) ?? null
  let reason: AuthState['reason'] = null
  if (session?.token && Date.parse(session.expiresAt) < Date.now()) {
    session = { ...session, token: null }
    reason = 'expired'
    await setMeta('session', session)
  }
  const locked = Boolean(session?.token) && Boolean(await getMeta<boolean>('locked'))
  activate(session)
  authStore.set({ ready: true, session, locked, persisted: null, reason })
}

export async function installId(): Promise<string> {
  let id = await getMeta<string>('install')
  if (!id) {
    try {
      id = localStorage.getItem('kikapu.install') ?? undefined
    } catch {
      id = undefined
    }
    id ??= uuid7()
    await setMeta('install', id)
  }
  try {
    localStorage.setItem('kikapu.install', id)
  } catch {
    // Private mode: IndexedDB still holds it.
  }
  return id
}

/** +254712345678 back to 0712345678, the way people write their own number. */
function localPhone(stored: string): string {
  return /^\+254[17]\d{8}$/.test(stored) ? `0${stored.slice(4)}` : stored
}

export async function rememberedSignIn(): Promise<{ deviceLabel: string; staffCode: string }> {
  return {
    deviceLabel: (await getMeta<string>('deviceLabel')) ?? '',
    staffCode: localPhone((await getMeta<string>('lastStaffCode')) ?? ''),
  }
}

export async function signIn(staffCode: string, pin: string, deviceLabel: string): Promise<Session> {
  const install = await installId()
  const raw = await api<unknown>('/auth/pin', {
    method: 'POST',
    anonymous: true,
    body: {
      // The same normalising as the server, so 0712 345 678 and +254712345678 are one person.
      staff_code: tryNormalisePhone(staffCode) ?? staffCode.trim(),
      pin,
      device_id: install,
      device_label: deviceLabel.trim(),
    },
  })
  const data = signInResponse.parse(raw)
  const previous = await getMeta<Session>('session')
  const previousEvent = await getMeta<string>('eventId')
  // Each role gets a different copy (masked phones for the lorry, guests only at the gate), so a new role
  // starts from a fresh snapshot. The outbox is kept.
  if (
    !previous ||
    previous.staff.role !== data.staff.role ||
    previous.staff.is_named_deacon !== data.staff.is_named_deacon ||
    previousEvent !== data.event.id
  ) {
    if (previousEvent && previousEvent !== data.event.id) {
      // The real event and its practice twin are one family: their waiting actions are still sent (D66).
      const family = [data.event.id, data.event.home_event_id ?? data.event.id]
      if (family.includes(previousEvent)) await holdBackOutside(family, copy.errors.otherEvent)
      else await holdBackOtherEvent(copy.errors.otherEvent)
    }
    await clearSnapshot()
    await relayPending()
  }
  const session: Session = {
    token: data.token,
    expiresAt: data.expires_at,
    staff: data.staff as Staff,
    device: data.device as Device,
    keySecret: data.key_secret ?? null,
    signedInAt: Date.now(),
  }
  const verifier = await makeVerifier(pin, data.staff.code)
  await db.transaction('rw', db.meta, async () => {
    const counterLabel = await getMeta<string>('churchLabel')
    const localNext = await getMeta<number>('churchNext')
    await setMeta(
      'churchNext',
      counterLabel === data.device.label
        ? Math.max(localNext ?? 1, data.church_id_next)
        : data.church_id_next,
    )
    await setMeta('churchLabel', data.device.label)
    await setMeta('session', session)
    await setMeta('verifier', verifier)
    await setMeta('localTries', 0)
    await setMeta('locked', false)
    await setMeta('event', data.event as unknown as EventInfo)
    await setMeta('eventId', data.event.id)
    await setMeta('deviceLabel', data.device.label)
    await setMeta('lastStaffCode', data.staff.code)
  })
  activate(session)
  authStore.set({ ready: true, session, locked: false, persisted: authStore.get().persisted, reason: null })
  void requestPersistence().then((persisted) => authStore.set((state) => ({ ...state, persisted })))
  return session
}

async function dropToken(reason: NonNullable<AuthState['reason']>): Promise<void> {
  const session = authStore.get().session
  const next = session ? { ...session, token: null } : null
  await db.transaction('rw', db.meta, async () => {
    if (next) await setMeta('session', next)
    await deleteMeta('verifier')
    await setMeta('locked', false)
    await setMeta('localTries', 0)
  })
  activate(next)
  authStore.set((state) => ({ ...state, session: next, locked: false, reason }))
}

export async function signOut(): Promise<void> {
  try {
    await api('/auth/logout', { method: 'POST', body: {}, timeoutMs: 5_000 })
  } catch {
    // Signing out works offline too; the token expires at the end of the day anyway.
  }
  await dropToken('signed_out')
}

/** The server said 401: the token is no good. The outbox is kept for the next sign-in. */
export async function tokenRejected(): Promise<void> {
  await dropToken('expired')
}

export async function lockNow(): Promise<void> {
  if (!signedIn()) return
  await setMeta('locked', true)
  authStore.set((state) => ({ ...state, locked: true }))
}

export type UnlockResult = { result: 'ok' | 'wrong' | 'wiped'; left: number }

export async function unlock(pin: string): Promise<UnlockResult> {
  const verifier = await getMeta<PinVerifier>('verifier')
  if (!verifier) {
    await dropToken('wiped')
    return { result: 'wiped', left: 0 }
  }
  if (await checkPin(pin, verifier)) {
    await setMeta('localTries', 0)
    await setMeta('locked', false)
    authStore.set((state) => ({ ...state, locked: false }))
    return { result: 'ok', left: MAX_LOCAL_TRIES }
  }
  const state = afterWrongPin((await getMeta<number>('localTries')) ?? 0)
  await setMeta('localTries', state.tries)
  if (state.wipe) {
    await dropToken('wiped')
    return { result: 'wiped', left: 0 }
  }
  return { result: 'wrong', left: state.left }
}

/** The next church ID for a family with no phone, for example D1-017. */
export async function takeChurchId(): Promise<string> {
  return db.transaction('rw', db.meta, async () => {
    const session = await getMeta<Session>('session')
    const shortCode = session?.device.short_code ?? 'X'
    const result = nextChurchId(shortCode, (await getMeta<number>('churchNext')) ?? 1, null)
    await setMeta('churchNext', result.next)
    return result.id
  })
}

/** The same rules as the server (api/apps/accounts/staff_admin.py), for an answer before anything is sent. */
export function pinProblem(pin: string, phone: string): string | null {
  if (!/^\d{4,6}$/.test(pin)) return copy.pin.digits
  if (['1234', '0000', '1111'].includes(pin)) return copy.pin.weak
  if (pin === phone.replace(/\D/g, '').slice(-4)) return copy.pin.phone
  return null
}

/** Change this person's PIN on the server, then the PIN the idle lock checks on this phone. Needs internet. */
export async function changePin(oldPin: string, newPin: string): Promise<void> {
  const session = authStore.get().session
  if (!session) return
  const raw = await api<{ staff: Staff }>('/auth/pin/change', {
    method: 'POST',
    body: { old_pin: oldPin, new_pin: newPin },
  })
  const next: Session = { ...session, staff: { ...session.staff, ...raw.staff, must_change_pin: false } }
  const verifier = await makeVerifier(newPin, next.staff.code)
  await db.transaction('rw', db.meta, async () => {
    await setMeta('session', next)
    await setMeta('verifier', verifier)
    await setMeta('localTries', 0)
  })
  authStore.set((state) => ({ ...state, session: next }))
}
