/** The administrator's screens, loaded only when an administrator opens them (brief 15: split the Admin code). */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { lazy, Suspense } from 'react'
import { Route, Routes } from 'react-router'
import { Skeleton } from '../../ui/Layout'
import { Shell } from '../../ui/Shell'
import { Audit } from './Audit'
import { Board } from './Board'
import { Conflicts } from './Conflicts'
import { Paper } from './Paper'
import { Phones } from './Phones'
import { Settings } from './Settings'
import { Stock } from './Stock'
import { System } from './System'
import { StaffScreen } from './Staff'
import { Texts } from './Texts'

const Reports = lazy(() => import('./Reports'))

const client = new QueryClient({
  defaultOptions: {
    queries: { retry: 1, staleTime: 2_000, refetchOnWindowFocus: true },
  },
})

export default function AdminRoutes() {
  return (
    <QueryClientProvider client={client}>
      <Shell wide>
        <Suspense fallback={<Skeleton height={160} count={2} />}>
          <Routes>
            <Route index element={<Board />} />
            <Route path="settings" element={<Settings />} />
            <Route path="stock" element={<Stock />} />
            <Route path="conflicts" element={<Conflicts />} />
            <Route path="phones" element={<Phones />} />
            <Route path="paper" element={<Paper />} />
            <Route path="reports" element={<Reports />} />
            <Route path="texts" element={<Texts />} />
            <Route path="audit" element={<Audit />} />
            <Route path="system" element={<System />} />
            <Route path="staff" element={<StaffScreen />} />
          </Routes>
        </Suspense>
      </Shell>
    </QueryClientProvider>
  )
}
