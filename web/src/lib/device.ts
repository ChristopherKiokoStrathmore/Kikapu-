/** Phone features: vibration, the screen wake lock, persistent storage and the install prompt (brief 9 to 11). */

export function buzz(kind: 'ok' | 'refused'): void {
  try {
    navigator.vibrate?.(kind === 'ok' ? 80 : [90, 70, 90])
  } catch {
    // Vibration is a nicety; some browsers throw when the page has not been touched yet.
  }
}

export async function requestPersistence(): Promise<boolean> {
  try {
    if (!navigator.storage?.persist) return false
    if (await navigator.storage.persisted()) return true
    return await navigator.storage.persist()
  } catch {
    return false
  }
}

interface WakeLockSentinelLike {
  release(): Promise<void>
}

/** Keeps the screen on while the lorry and gate screens are open; asks again when the tab comes back. */
export function holdWakeLock(): () => void {
  let sentinel: WakeLockSentinelLike | null = null
  let stopped = false
  const request = async () => {
    try {
      const nav = navigator as Navigator & {
        wakeLock?: { request(type: 'screen'): Promise<WakeLockSentinelLike> }
      }
      if (!nav.wakeLock || document.visibilityState !== 'visible') return
      sentinel = await nav.wakeLock.request('screen')
      if (stopped) await sentinel.release()
    } catch {
      sentinel = null
    }
  }
  const onVisible = () => {
    if (document.visibilityState === 'visible') void request()
  }
  void request()
  document.addEventListener('visibilitychange', onVisible)
  return () => {
    stopped = true
    document.removeEventListener('visibilitychange', onVisible)
    void sentinel?.release().catch(() => undefined)
  }
}

export interface InstallPromptEvent extends Event {
  prompt(): Promise<void>
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>
}

let deferredInstall: InstallPromptEvent | null = null
const installListeners = new Set<() => void>()

export function captureInstallPrompt(): void {
  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault()
    deferredInstall = event as InstallPromptEvent
    installListeners.forEach((listener) => listener())
  })
  window.addEventListener('appinstalled', () => {
    deferredInstall = null
    installListeners.forEach((listener) => listener())
  })
}

export function canInstall(): boolean {
  return deferredInstall !== null
}

export function onInstallChange(listener: () => void): () => void {
  installListeners.add(listener)
  return () => installListeners.delete(listener)
}

export async function promptInstall(): Promise<boolean> {
  if (!deferredInstall) return false
  await deferredInstall.prompt()
  const choice = await deferredInstall.userChoice
  deferredInstall = null
  installListeners.forEach((listener) => listener())
  return choice.outcome === 'accepted'
}

export function isStandalone(): boolean {
  const nav = navigator as Navigator & { standalone?: boolean }
  return window.matchMedia?.('(display-mode: standalone)').matches || nav.standalone === true
}

export function isIos(): boolean {
  const ua = navigator.userAgent
  return /iPhone|iPad|iPod/.test(ua) || (ua.includes('Macintosh') && navigator.maxTouchPoints > 1)
}
