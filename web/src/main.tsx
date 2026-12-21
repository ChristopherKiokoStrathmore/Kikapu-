import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router'
import { App } from './App'
import { onClockOffset, primeClockOffset } from './data/api'
import { getMeta, setMeta } from './data/db'
import { loadSession } from './data/session'
import { captureInstallPrompt } from './lib/device'
import { initSentry } from './lib/sentry'
import { registerServiceWorker } from './lib/serviceWorker'
import './styles/global.css'

captureInstallPrompt()
void initSentry()

let lastSaved = 0
onClockOffset((offset) => {
  if (Date.now() - lastSaved > 60_000) {
    lastSaved = Date.now()
    void setMeta('clockOffset', offset)
  }
})

async function start() {
  primeClockOffset(await getMeta<number>('clockOffset'))
  await loadSession()
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <BrowserRouter>
        <App />
      </BrowserRouter>
    </StrictMode>,
  )
  registerServiceWorker()
}

void start()
