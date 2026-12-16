import { ArrowRight, MapPinned } from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import { api, isLocalServer } from '@/api'
import { ROLE_LABELS } from '@/core/domain'
import { useAuth } from '../auth'
import { useAsync } from '../lib/useAsync'
import { Loading } from '../components/ui'

export default function LoginPage() {
  const { login } = useAuth()
  const nav = useNavigate()
  const users = useAsync(() => Promise.all([api.listDemoUsers(), api.listDemoClients()]), [])
  return (
    <div className="flex min-h-full items-center justify-center bg-gradient-to-br from-slate-900 via-slate-800 to-brand-900 p-4">
      <div className="card w-full max-w-md p-8">
        <div className="mb-6 flex items-center gap-3">
          <div className="rounded-xl bg-brand-600 p-2.5 text-white">
            <MapPinned size={24} />
          </div>
          <div>
            <h1 className="text-xl font-semibold">Emonk GPS</h1>
            <p className="text-sm text-slate-500">Plataforma de rastreo multi-proveedor</p>
          </div>
        </div>
        <div className="mb-4 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800">
          {isLocalServer
            ? 'Entorno local: todavía sin contraseñas (llegan con Cognito). Elige un usuario para entrar.'
            : 'Demo con datos ficticios. Los nombres de empresas se usan solo como ejemplo y no representan una relación comercial. Elige un usuario para entrar.'}
        </div>
        {users.loading ? (
          <Loading />
        ) : (
          <div className="space-y-2">
            {users.data?.[0].map((u) => (
              <button
                key={u.id}
                onClick={async () => {
                  await login(u.id)
                  nav('/')
                }}
                className="group flex w-full items-center justify-between rounded-lg border border-slate-200 px-4 py-3 text-left transition hover:border-brand-500 hover:bg-brand-50"
              >
                <div>
                  <div className="text-sm font-medium">{u.name}</div>
                  <div className="text-xs text-slate-500">
                    {ROLE_LABELS[u.role]}
                    {u.clientId && ` · ${users.data?.[1].find((c) => c.id === u.clientId)?.name ?? ''}`}
                  </div>
                </div>
                <ArrowRight size={16} className="text-slate-300 group-hover:text-brand-600" />
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
