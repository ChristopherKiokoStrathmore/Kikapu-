/**
 * Sentry for the browser, loaded only when VITE_SENTRY_DSN is set (docs/decisions.md D33), with personal data
 * scrubbed: no request bodies, no query strings (search carries phone numbers), no long digit runs.
 */
import { APP_VERSION } from './config'

const DIGITS = /\+?\d[\d\s-]{6,}\d/g

export function scrubText(value: string): string {
  return value.replace(DIGITS, '[number]')
}

export function scrubUrl(value: string): string {
  return value.split('?')[0] ?? value
}

export async function initSentry(): Promise<void> {
  const dsn = import.meta.env.VITE_SENTRY_DSN
  if (!dsn) return
  const Sentry = await import('@sentry/browser')
  Sentry.init({
    dsn,
    release: `kikapu-web@${APP_VERSION}`,
    sendDefaultPii: false,
    tracesSampleRate: 0,
    beforeBreadcrumb(breadcrumb) {
      if (breadcrumb.category === 'ui.input') return null
      if (breadcrumb.data && typeof breadcrumb.data.url === 'string') {
        breadcrumb.data = { ...breadcrumb.data, url: scrubUrl(breadcrumb.data.url) }
      }
      if (breadcrumb.message) breadcrumb.message = scrubText(breadcrumb.message)
      return breadcrumb
    },
    beforeSend(event) {
      delete event.user
      if (event.request) {
        delete event.request.data
        delete event.request.cookies
        delete event.request.headers
        if (event.request.url) event.request.url = scrubUrl(event.request.url)
        delete event.request.query_string
      }
      if (event.message) event.message = scrubText(event.message)
      for (const exception of event.exception?.values ?? []) {
        if (exception.value) exception.value = scrubText(exception.value)
      }
      return event
    },
  })
}
