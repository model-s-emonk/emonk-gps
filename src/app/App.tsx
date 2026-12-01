import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom'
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

export default function App() {
  return (
    <AuthProvider>
      <BrowserRouter basename={import.meta.env.BASE_URL}>
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          <Route path="/*" element={<Guarded />} />
        </Routes>
      </BrowserRouter>
    </AuthProvider>
  )
}
