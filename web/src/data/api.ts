/** The one place that talks to the API: auth headers, the error envelope, timeouts and the clock offset. */
import { offsetSample, setClockOffset, clockOffset, smoothOffset } from '../lib/clock'
import { API_BASE, APP_VERSION } from '../lib/config'
import type { ApiErrorBody } from './types'

export class ApiFailure extends Error {
  readonly status: number
  readonly code: string
  readonly details: Record<string, unknown>

  constructor(status: number, code: string, message: string, details: Record<string, unknown> = {}) {
    super(message)
    this.status = status
    this.code = code
    this.details = details
  }

  /** Network errors, timeouts, rate limits and 5xx are worth trying again. */
  get retryable(): boolean {
    return this.status === 0 || this.status === 429 || this.status >= 500
  }
}

interface Auth {
  token: string
  deviceId: string
}

let auth: Auth | null = null
let offsetSeen = false
const offsetListeners = new Set<(offset: number) => void>()

export function setAuth(next: Auth | null): void {
  auth = next
}

export function hasAuth(): boolean {
  return auth !== null
}

export function onClockOffset(listener: (offset: number) => void): () => void {
  offsetListeners.add(listener)
  return () => offsetListeners.delete(listener)
}

export function primeClockOffset(offset: number | undefined): void {
  if (typeof offset === 'number' && !offsetSeen) setClockOffset(offset)
}

function noteServerTime(serverTime: unknown, receivedAt: number): void {
  if (typeof serverTime !== 'string') return
  const sample = offsetSample(serverTime, receivedAt)
  if (sample === null) return
  const next = smoothOffset(offsetSeen ? clockOffset() : null, sample)
  offsetSeen = true
  setClockOffset(next)
  offsetListeners.forEach((listener) => listener(next))
}

export interface RequestOptions {
  method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE'
  body?: unknown
  headers?: Record<string, string>
  timeoutMs?: number
  /** Sign-in sends no token: an old one would be refused before the PIN is checked. */
  anonymous?: boolean
}

async function send(path: string, options: RequestOptions, accept: string): Promise<Response> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? 15_000)
  const headers: Record<string, string> = { Accept: accept, 'X-App-Version': APP_VERSION, ...options.headers }
  if (options.body !== undefined) headers['Content-Type'] = 'application/json'
  if (auth && !options.anonymous) {
    headers.Authorization = `Bearer ${auth.token}`
    headers['X-Device-Id'] = auth.deviceId
  }
  try {
    return await fetch(`${API_BASE}${path}`, {
      method: options.method ?? 'GET',
      headers,
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
      signal: controller.signal,
      cache: 'no-store',
      credentials: 'omit',
    })
  } catch {
    throw new ApiFailure(0, 'network', 'No connection.')
  } finally {
    clearTimeout(timer)
  }
}

async function failure(response: Response, data: unknown): Promise<ApiFailure> {
  const body = (data as { error?: ApiErrorBody } | null)?.error
  return new ApiFailure(
    response.status,
    body?.code ?? `http_${response.status}`,
    body?.message ?? (response.statusText || 'The server refused this.'),
    body?.details ?? {},
  )
}

export async function api<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const response = await send(path, options, 'application/json')
  const receivedAt = Date.now()
  let data: unknown = null
  if ((response.headers.get('Content-Type') ?? '').includes('json')) {
    try {
      data = await response.json()
    } catch {
      data = null
    }
  }
  if (data && typeof data === 'object')
    noteServerTime((data as { server_time?: unknown }).server_time, receivedAt)
  if (!response.ok) throw await failure(response, data)
  return data as T
}

/** Downloads a report or export with the sign-in token, then saves it with the server's file name. */
export async function download(path: string, fallbackName: string): Promise<void> {
  const response = await send(path, { timeoutMs: 60_000 }, '*/*')
  if (!response.ok) {
    let data: unknown = null
    try {
      data = await response.json()
    } catch {
      data = null
    }
    throw await failure(response, data)
  }
  const blob = await response.blob()
  const disposition = response.headers.get('Content-Disposition') ?? ''
  const name = /filename="?([^";]+)"?/.exec(disposition)?.[1] ?? fallbackName
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = name
  document.body.appendChild(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
}
