import { describe, expect, it } from 'vitest'
import { backoffCeiling, backoffDelay, BACKOFF_CAP_MS, BACKOFF_FLOOR_MS } from './backoff'
import { nextChurchId } from './churchId'
import { offsetSample, parseServerTime, smoothOffset } from './clock'
import { keyHash } from './hmac'
import {
  displayPhone,
  isChurchId,
  maskPhone,
  normaliseName,
  normalisePhone,
  surnameInitial,
  tryNormalisePhone,
} from './normalise'
import { afterWrongPin, checkPin, makeVerifier, MAX_LOCAL_TRIES } from './pinVerifier'
import { uuid7 } from './uuid7'

describe('backoff (full jitter, 1 s to 30 s)', () => {
  it('doubles the ceiling from 1 second and caps it at 30 seconds', () => {
    expect(backoffCeiling(0)).toBe(1_000)
    expect(backoffCeiling(1)).toBe(2_000)
    expect(backoffCeiling(4)).toBe(16_000)
    expect(backoffCeiling(5)).toBe(BACKOFF_CAP_MS)
    expect(backoffCeiling(50)).toBe(BACKOFF_CAP_MS)
  })
  it('picks anywhere below the ceiling, never below the floor', () => {
    expect(backoffDelay(3, () => 0)).toBe(BACKOFF_FLOOR_MS)
    expect(backoffDelay(3, () => 0.5)).toBe(4_000)
    expect(backoffDelay(10, () => 0.999)).toBeLessThan(BACKOFF_CAP_MS)
    for (let i = 0; i < 200; i += 1) {
      const delay = backoffDelay(i % 8)
      expect(delay).toBeGreaterThanOrEqual(BACKOFF_FLOOR_MS)
      expect(delay).toBeLessThanOrEqual(BACKOFF_CAP_MS)
    }
  })
})

describe('clock offset', () => {
  it('reads Django time with microseconds and a time zone', () => {
    expect(parseServerTime('2026-12-25T10:00:00.123456+03:00')).toBe(Date.UTC(2026, 11, 25, 7, 0, 0, 123))
    expect(parseServerTime('nonsense')).toBeNull()
  })
  it('is server time minus local time at the response', () => {
    const local = Date.UTC(2026, 11, 25, 7, 0, 0)
    expect(offsetSample('2026-12-25T10:00:05+03:00', local)).toBe(5_000)
  })
  it('smooths small noise and takes a big jump at once', () => {
    expect(smoothOffset(null, 4_000)).toBe(4_000)
    expect(smoothOffset(4_000, 5_000)).toBe(4_300)
    expect(smoothOffset(4_000, 3_600_000)).toBe(3_600_000)
  })
})

describe('church ID counter', () => {
  it('formats the short code and a three-digit number', () => {
    expect(nextChurchId('d1', 17, 3)).toEqual({ id: 'D1-017', next: 18 })
  })
  it('takes the server number when it is higher (a spare phone took over the label)', () => {
    expect(nextChurchId('D2', 4, 41)).toEqual({ id: 'D2-041', next: 42 })
    expect(nextChurchId('D2', null, null)).toEqual({ id: 'D2-001', next: 2 })
  })
  it('makes IDs the server accepts', () => {
    expect(isChurchId(nextChurchId('D3', 999, 1).id)).toBe(true)
    expect(isChurchId(nextChurchId('D3', 1000, 1).id)).toBe(true)
  })
})

describe('local PIN verifier and lockout', () => {
  it('accepts the right PIN and refuses a wrong one', async () => {
    const verifier = await makeVerifier('2468', 'D-01', 1_000)
    expect(verifier.hash).not.toContain('2468')
    expect(await checkPin('2468', verifier)).toBe(true)
    expect(await checkPin('2469', verifier)).toBe(false)
  })
  it('uses 200,000 rounds by default', async () => {
    const verifier = await makeVerifier('1357', 'L-01')
    expect(verifier.iterations).toBe(200_000)
  })
  it('wipes after five wrong PINs', () => {
    let tries = 0
    for (let i = 1; i < MAX_LOCAL_TRIES; i += 1) {
      const state = afterWrongPin(tries)
      expect(state.wipe).toBe(false)
      tries = state.tries
    }
    expect(afterWrongPin(tries)).toEqual({ tries: 5, wipe: true, left: 0 })
  })
})

describe('normalising like the server', () => {
  it.each([
    ['0712 345 678', '+254712345678'],
    ['0112-345-678', '+254112345678'],
    ['712345678', '+254712345678'],
    ['254712345678', '+254712345678'],
    ['+254 712 345 678', '+254712345678'],
    ['00254712345678', '+254712345678'],
    ['+447700900123', '+447700900123'],
  ])('%s becomes %s', (raw, e164) => {
    expect(normalisePhone(raw)).toBe(e164)
  })
  it('refuses numbers that are not Kenyan mobiles', () => {
    expect(tryNormalisePhone('0812345678')).toBeNull()
    expect(tryNormalisePhone('07123')).toBeNull()
    expect(tryNormalisePhone('07abc45678')).toBeNull()
  })
  it('normalises names: accents, apostrophes and punctuation', () => {
    expect(normaliseName('  Mary-Jane  O’Neill ')).toBe('mary jane oneill')
    expect(normaliseName('José Ñandú')).toBe('jose nandu')
    expect(surnameInitial('kevin otieno')).toBe('O')
  })
  it('masks and displays numbers', () => {
    expect(maskPhone('+254712345678')).toBe('*****678')
    expect(displayPhone('+254712345678')).toBe('0712 345 678')
  })
})

describe('key hash', () => {
  it('matches the server: HMAC-SHA256, first 32 hex characters', async () => {
    // hmac.new(b"secret", b"+254712345678", hashlib.sha256).hexdigest()[:32]
    expect(await keyHash('secret', '+254712345678')).toBe('c1f064269cf52d18e79c2363a967d752')
  })
})

describe('uuid7', () => {
  it('is version 7 and sorts by time', () => {
    const a = uuid7(1_700_000_000_000)
    const b = uuid7(1_700_000_000_001)
    expect(a).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
    expect(a < b).toBe(true)
  })
})
