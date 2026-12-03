import { Bell, Building2, Cpu, LogOut, Map, Plug, RotateCcw, Users } from 'lucide-react'
import type { ReactNode } from 'react'
import { NavLink, useLocation } from 'react-router-dom'
import { api } from '@/api'
import { ROLE_LABELS } from '@/core/domain'
import { useAuth } from './auth'
import { ClientLogo } from './components/ClientLogo'

export default function Layout({ children }: { children: ReactNode }) {
  const { user, client, logout } = useAuth()
  const loc = useLocation()
  const fullBleed = loc.pathname === '/'
  const items = [
    { to: '/', label: 'Mapa en vivo', icon: Map, show: true },
    { to: '/devices', label: 'Dispositivos', icon: Cpu, show: true },
    { to: '/alarms', label: 'Alarmas', icon: Bell, show: true },
    { to: '/clients', label: 'Clientes', icon: Building2, show: user?.role === 'platform_admin' },
    { to: '/users', label: 'Usuarios', icon: Users, show: user?.role === 'client_admin' },
    { to: '/providers', label: 'Proveedores', icon: Plug, show: user?.role === 'platform_admin' },
  ]
  return (
    <div className="flex h-full flex-col md:flex-row">
      <aside className="flex shrink-0 flex-col bg-slate-900 text-slate-300 md:w-60">
        {client?.logoUrl ? (
          // Marca blanca: el usuario de un cliente ve el logo de su empresa
          <div className="px-4 py-4">
            <div className="flex h-16 items-center justify-center rounded-lg bg-white px-3 py-2">
              <ClientLogo client={client} className="h-full w-full" />
            </div>
            <div className="mt-2 text-center text-[11px] text-slate-400">Gestión de flotas</div>
          </div>
        ) : client ? (
          <div className="flex items-center gap-2 px-5 py-4">
            <ClientLogo client={client} className="h-8 w-8 shrink-0" />
            <div className="min-w-0">
              <div className="truncate font-semibold text-white">{client.name}</div>
              <div className="text-[11px] text-slate-400">Gestión de flotas</div>
            </div>
          </div>
        ) : (
          <div className="flex items-center gap-2 px-5 py-4">
            <img src={`${import.meta.env.BASE_URL}favicon.svg`} className="h-8 w-8" alt="" />
            <div>
              <div className="font-semibold text-white">Emonk GPS</div>
              <div className="text-[11px] text-slate-400">Gestión de flotas</div>
            </div>
          </div>
        )}
        <nav className="flex gap-1 overflow-x-auto px-3 pb-3 md:flex-1 md:flex-col md:overflow-visible">
          {items
            .filter((i) => i.show)
            .map((i) => (
              <NavLink
                key={i.to}
                to={i.to}
                end={i.to === '/'}
                className={({ isActive }) =>
                  `flex items-center gap-3 whitespace-nowrap rounded-lg px-3 py-2 text-sm transition ${isActive ? 'bg-brand-600 text-white' : 'hover:bg-slate-800 hover:text-white'}`
                }
              >
                <i.icon size={17} /> {i.label}
              </NavLink>
            ))}
        </nav>
        <div className="hidden px-4 pb-3 text-[11px] leading-snug text-amber-300/80 md:block">
          Demo con datos ficticios. Los nombres de empresas son solo de ejemplo y no representan una relación comercial.
        </div>
        <div className="hidden border-t border-slate-800 p-4 md:block">
          <div className="text-sm font-medium text-white">{user?.name}</div>
          <div className="text-xs text-slate-400">{user && ROLE_LABELS[user.role]}</div>
          <div className="mt-3 flex gap-2">
            <button onClick={logout} className="flex items-center gap-1.5 rounded-md px-2 py-1 text-xs hover:bg-slate-800 hover:text-white">
              <LogOut size={14} /> Salir
            </button>
            <button
              onClick={async () => {
                if (!confirm('¿Restaurar los datos de demostración? Se perderán los cambios.')) return
                await api.resetDemo()
                location.reload()
              }}
              className="flex items-center gap-1.5 rounded-md px-2 py-1 text-xs hover:bg-slate-800 hover:text-white"
              title="Restaurar datos de demo"
            >
              <RotateCcw size={14} /> Reset demo
            </button>
          </div>
        </div>
      </aside>
      <main className={`min-h-0 flex-1 ${fullBleed ? 'overflow-hidden' : 'overflow-y-auto'}`}>
        {fullBleed ? children : <div className="mx-auto max-w-7xl p-4 md:p-8">{children}</div>}
      </main>
    </div>
  )
}
