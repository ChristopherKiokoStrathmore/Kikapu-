/**
 * The local PIN verifier for the idle lock (brief 7.1): PBKDF2-SHA256, 200,000 rounds, random salt.
 * Five wrong PINs on the phone wipe the sign-in token but keep the outbox.
 */
import { fromHex, toHex } from './hmac'

export const PIN_ITERATIONS = 200_000
export const MAX_LOCAL_TRIES = 5

export interface PinVerifier {
  /** The staff member's phone number, normalised exactly as the server stores it. */
  staffCode: string
  salt: string
  hash: string
  iterations: number
}

async function derive(pin: string, salt: Uint8Array, iterations: number): Promise<string> {
  const material = await crypto.subtle.importKey('raw', new TextEncoder().encode(pin), 'PBKDF2', false, [
    'deriveBits',
  ])
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt: salt as BufferSource, iterations },
    material,
    256,
  )
  return toHex(new Uint8Array(bits))
}

export async function makeVerifier(
  pin: string,
  staffCode: string,
  iterations: number = PIN_ITERATIONS,
): Promise<PinVerifier> {
  const salt = new Uint8Array(16)
  crypto.getRandomValues(salt)
  return { staffCode, salt: toHex(salt), hash: await derive(pin, salt, iterations), iterations }
}

export async function checkPin(pin: string, verifier: PinVerifier): Promise<boolean> {
  const hash = await derive(pin, fromHex(verifier.salt), verifier.iterations)
  let diff = hash.length ^ verifier.hash.length
  for (let i = 0; i < Math.min(hash.length, verifier.hash.length); i += 1) {
    diff |= hash.charCodeAt(i) ^ verifier.hash.charCodeAt(i)
  }
  return diff === 0
}

export interface LockoutState {
  tries: number
  wipe: boolean
  left: number
}

/** After a wrong PIN: count it, and say whether the sign-in must be wiped. */
export function afterWrongPin(previousTries: number): LockoutState {
  const tries = previousTries + 1
  return { tries, wipe: tries >= MAX_LOCAL_TRIES, left: Math.max(0, MAX_LOCAL_TRIES - tries) }
}
