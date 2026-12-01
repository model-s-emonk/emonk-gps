import { Check, Minus } from 'lucide-react'
import { api } from '@/api'
import { ErrorBox, Loading, PageHeader } from '../components/ui'
import { useAsync } from '../lib/useAsync'

const INGESTION = { poll: 'Consulta API (polling)', push: 'Webhook (push)', tcp: 'Socket TCP directo' }
const CAPS: [string, string][] = [
  ['track', 'Historial'],
  ['alarms', 'Alarmas'],
  ['mileage', 'Kilometraje'],
  ['bms', 'BMS baterías'],
  ['geocoding', 'Geocodificación'],
  ['deviceListing', 'Listado masivo'],
]

export default function ProvidersPage() {
  const res = useAsync(() => api.listProviders(), [])
  return (
    <>
      <PageHeader title="Proveedores de equipos" subtitle="Integraciones por fabricante. La plataforma normaliza todos al mismo modelo de datos." />
      <ErrorBox error={res.error} />
      {res.loading ? (
        <Loading />
      ) : (
        <div className="grid gap-5 lg:grid-cols-2">
          {res.data?.map((p) => (
            <div key={p.id} className="card p-5">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="font-semibold">{p.vendor}</div>
                  <div className="text-xs text-slate-500">
                    {p.name} · id <code>{p.id}</code>
                  </div>
                </div>
                <span className="rounded-full bg-slate-100 px-2.5 py-1 text-xs text-slate-700">{INGESTION[p.ingestion]}</span>
              </div>
              {p.notes && <p className="mt-3 text-sm text-slate-600">{p.notes}</p>}
              <div className="mt-4 grid grid-cols-2 gap-1.5 text-sm sm:grid-cols-3">
                {CAPS.map(([k, label]) => {
                  const on = p.capabilities[k as keyof typeof p.capabilities]
                  return (
                    <div key={k} className={`flex items-center gap-1.5 ${on ? 'text-slate-800' : 'text-slate-400'}`}>
                      {on ? <Check size={14} className="text-green-600" /> : <Minus size={14} />} {label}
                    </div>
                  )
                })}
              </div>
              <div className="mt-4 text-xs text-slate-500">
                <div className="mb-1 font-medium text-slate-700">Comandos</div>
                {p.commands.map((c) => c.label).join(' · ')}
              </div>
              <div className="mt-3 text-xs text-slate-500">
                <div className="mb-1 font-medium text-slate-700">Credenciales (Secrets Manager)</div>
                {p.credentialFields.map((c) => c.label).join(' · ')}
              </div>
              <div className="mt-3 text-xs text-slate-500">
                <div className="mb-1 font-medium text-slate-700">Modelos</div>
                {p.models.join(' · ')}
              </div>
            </div>
          ))}
        </div>
      )}
    </>
  )
}
