import { lazy, Suspense, useEffect, type ReactNode } from 'react'
import { Navigate, Outlet, Route, Routes } from 'react-router'
import { copy } from './copy/en-GB'
import { useMeta, useStore } from './data/hooks'
import { authStore, lockNow } from './data/session'
import { engine } from './data/sync'
import type { EventInfo, Role } from './data/types'
import { DeskScreen } from './screens/Desk'
import { GateScreen } from './screens/Gate'
import { ChoosePin } from './screens/ChoosePin'
import { LockScreen, Login } from './screens/Login'
import { LorryScreen } from './screens/Lorry'
import { ReviewScreen } from './screens/Review'
import { Shell } from './ui/Shell'

const AdminRoutes = lazy(() => import('./screens/admin/AdminRoutes'))

const HOME: Record<Role, string> = {
  desk: '/desk',
  lorry: '/lorry',
  gate: '/gate',
  admin: '/admin',
  developer: '/admin/system',
}

function useIdleLock(minutes: number) {
  useEffect(() => {
    if (!minutes || minutes <= 0) return
    let last = Date.now()
    const touch = () => {
      last = Date.now()
    }
    const check = () => {
      if (Date.now() - last >= minutes * 60_000) void lockNow()
    }
    const events = ['pointerdown', 'keydown', 'touchstart', 'scroll'] as const
    events.forEach((name) => window.addEventListener(name, touch, { passive: true }))
    const onVisible = () => {
      if (document.visibilityState === 'visible') check()
    }
    document.addEventListener('visibilitychange', onVisible)
    const timer = setInterval(check, 15_000)
    return () => {
      events.forEach((name) => window.removeEventListener(name, touch))
      document.removeEventListener('visibilitychange', onVisible)
      clearInterval(timer)
    }
  }, [minutes])
}

function SignedIn() {
  const { ready, session, locked } = useStore(authStore)
  const event = useMeta<EventInfo | null>('event', null)
  useIdleLock(event?.settings.idle_lock_minutes ?? 10)
  const mustChange = Boolean(session?.staff.must_change_pin)
  useEffect(() => {
    // The server refuses everything but a PIN change until the default PIN is replaced.
    if (session?.token && !mustChange) void engine.start()
  }, [session?.token, mustChange])
  if (!ready) return <p className="muted">{copy.common.loading}</p>
  if (!session?.token) return <Navigate to="/login" replace />
  if (locked) return <LockScreen />
  if (mustChange) return <ChoosePin />
  return <Outlet />
}

function Allow({ roles, children }: { roles: Role[]; children: ReactNode }) {
  const { session } = useStore(authStore)
  if (!session) return null
  if (!roles.includes(session.staff.role)) return <Navigate to={HOME[session.staff.role]} replace />
  return <>{children}</>
}

function Home() {
  const { session } = useStore(authStore)
  return <Navigate to={session ? HOME[session.staff.role] : '/login'} replace />
}

function LoginRoute() {
  const { ready, session } = useStore(authStore)
  if (!ready) return null
  if (session?.token) return <Navigate to="/" replace />
  return <Login />
}

export function App() {
  return (
    <Routes>
      <Route path="/login" element={<LoginRoute />} />
      <Route element={<SignedIn />}>
        <Route index element={<Home />} />
        <Route
          path="desk"
          element={
            <Allow roles={['desk', 'admin', 'developer']}>
              <Shell>
                <DeskScreen />
              </Shell>
            </Allow>
          }
        />
        <Route
          path="review"
          element={
            <Shell>
              <ReviewScreen />
            </Shell>
          }
        />
        <Route
          path="lorry"
          element={
            <Allow roles={['lorry', 'admin', 'developer']}>
              <Shell>
                <LorryScreen />
              </Shell>
            </Allow>
          }
        />
        <Route
          path="gate"
          element={
            <Allow roles={['gate', 'admin', 'developer']}>
              <Shell>
                <GateScreen />
              </Shell>
            </Allow>
          }
        />
        <Route
          path="admin/*"
          element={
            <Allow roles={['admin', 'developer']}>
              <Suspense fallback={<p className="muted">{copy.common.loading}</p>}>
                <AdminRoutes />
              </Suspense>
            </Allow>
          }
        />
        <Route path="*" element={<Home />} />
      </Route>
    </Routes>
  )
}
