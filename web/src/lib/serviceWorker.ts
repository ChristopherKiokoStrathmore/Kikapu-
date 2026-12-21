/** Registers the service worker. A new version waits; Update is offered only when the outbox is empty (brief 10). */
import { Workbox } from 'workbox-window'
import { updateStore } from '../data/update'

export function registerServiceWorker(): void {
  if (!('serviceWorker' in navigator) || import.meta.env.DEV) return
  const wb = new Workbox('/sw.js')
  const offer = () => {
    updateStore.set({
      waiting: true,
      apply: () => {
        // The person tapped Update: reload once the new worker has taken over. Never automatic.
        wb.addEventListener('controlling', () => window.location.reload())
        wb.messageSkipWaiting()
      },
    })
  }
  wb.addEventListener('waiting', offer)
  void wb.register().then((registration) => {
    if (registration?.waiting) offer()
  })
  setInterval(() => void wb.update(), 30 * 60_000)
}
