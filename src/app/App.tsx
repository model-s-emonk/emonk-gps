import { BrowserRouter, HashRouter, Navigate, Route, Routes } from 'react-router-dom'
import { AuthProvider, useAuth } from './auth'
import Layout from './Layout'
import LoginPage from './pages/Login'
import FleetPage from './pages/Fleet'
import DevicesPage from './pages/Devices'
import DeviceDetailPage from './pages/DeviceDetail'
import AlarmsPage from './pages/Alarms'
import ClientsPage from './pages/Clients'
import ClientDetailPage from './pages/ClientDetail'
import UsersPage from './pages/Users'
import ProvidersPage from './pages/Providers'
import { Loading } from './components/ui'

function Guarded() {
  const { user, ready } = useAuth()
  if (!ready) return <Loading />
  if (!user) return <Navigate to="/login" replace />
  return (
    <Layout>
      <Routes>
        <Route path="/" element={<FleetPage />} />
        <Route path="/devices" element={<DevicesPage />} />
        <Route path="/devices/:id" element={<DeviceDetailPage />} />
        <Route path="/alarms" element={<AlarmsPage />} />
        {user.role === 'platform_admin' && (
          <>
            <Route path="/clients" element={<ClientsPage />} />
            <Route path="/clients/:id" element={<ClientDetailPage />} />
            <Route path="/providers" element={<ProvidersPage />} />
          </>
        )}
        {user.role === 'client_admin' && <Route path="/users" element={<UsersPage />} />}
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </Layout>
  )
}

/**
 * En hosting estático sin reescritura de rutas (GitHub Pages) usamos rutas con # para que
 * el servidor siempre entregue index.html con 200. En CloudFront se usará BrowserRouter.
 */
const Router = ({ children }: { children: React.ReactNode }) =>
  import.meta.env.VITE_HASH_ROUTER === 'true' ? <HashRouter>{children}</HashRouter> : <BrowserRouter basename={import.meta.env.BASE_URL}>{children}</BrowserRouter>

export default function App() {
  return (
    <AuthProvider>
      <Router>
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          <Route path="/*" element={<Guarded />} />
        </Routes>
      </Router>
    </AuthProvider>
  )
}
