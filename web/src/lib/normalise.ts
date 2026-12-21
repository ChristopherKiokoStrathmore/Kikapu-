/** The same rules as api/apps/registry/normalise.py, so the phone and the server agree on keys. */

export class InvalidPhone extends Error {}

const SEPARATORS = /[\s\-().]/g
const APOSTROPHES = /['\u2019\u2018`]/g
const PUNCTUATION = /[^\p{L}\p{N}\s]|_/gu
const MARKS = /\p{M}/gu
const SPACES = /\s+/g
export const CHURCH_ID_RE = /^[A-Z0-9]{1,3}-\d{3,4}$/

/** Kenyan numbers to E.164: 07xx and 01xx become +2547xx and +2541xx. Other countries are kept as given. */
export function normalisePhone(raw: string | null | undefined): string {
  let text = String(raw ?? '').replace(SEPARATORS, '')
  if (!text) throw new InvalidPhone('empty')
  if (text.startsWith('00')) text = `+${text.slice(2)}`
  let national: string
  if (text.startsWith('+')) {
    const digits = text.slice(1)
    if (!/^\d+$/.test(digits)) throw new InvalidPhone('letters')
    if (!digits.startsWith('254')) {
      if (digits.length >= 8 && digits.length <= 15) return `+${digits}`
      throw new InvalidPhone('length')
    }
    national = digits.slice(3)
  } else if (!/^\d+$/.test(text)) {
    throw new InvalidPhone('letters')
  } else if (text.startsWith('254') && text.length === 12) {
    national = text.slice(3)
  } else if (text.startsWith('0') && text.length === 10) {
    national = text.slice(1)
  } else if (text.length === 9) {
    national = text
  } else {
    throw new InvalidPhone('length')
  }
  if (national.length !== 9 || !'17'.includes(national[0]!)) throw new InvalidPhone('kenya')
  return `+254${national}`
}

export function tryNormalisePhone(raw: string | null | undefined): string | null {
  try {
    return normalisePhone(raw)
  } catch {
    return null
  }
}

/** Lower case, accents and punctuation removed, spaces collapsed. */
export function normaliseName(raw: string | null | undefined): string {
  return (raw ?? '')
    .normalize('NFKD')
    .replace(MARKS, '')
    .toLowerCase()
    .replace(APOSTROPHES, '')
    .replace(PUNCTUATION, ' ')
    .replace(SPACES, ' ')
    .trim()
}

export function nameTokens(raw: string | null | undefined): string[] {
  const text = normaliseName(raw)
  return text ? text.split(' ') : []
}

export function surname(fullName: string | null | undefined): string {
  const tokens = nameTokens(fullName)
  return tokens[tokens.length - 1] ?? ''
}

export function surnameInitial(fullName: string | null | undefined): string {
  const last = surname(fullName)
  return last && /\p{L}/u.test(last[0]!) ? last[0]!.toUpperCase() : ''
}

export function maskPhone(e164: string | null | undefined): string {
  return e164 ? `*****${e164.slice(-3)}` : ''
}

/** +254712345678 -> 0712 345 678, for reading aloud at the desk. */
export function displayPhone(e164: string | null | undefined): string {
  if (!e164) return ''
  if (e164.startsWith('*')) return e164
  if (e164.startsWith('+254') && e164.length === 13) {
    const local = `0${e164.slice(4)}`
    return `${local.slice(0, 4)} ${local.slice(4, 7)} ${local.slice(7)}`
  }
  return e164
}

export function isChurchId(value: string | null | undefined): boolean {
  return CHURCH_ID_RE.test((value ?? '').trim().toUpperCase())
}

export function digitsOnly(value: string): string {
  return value.replace(/\D/g, '')
}
