import { Plus, Search } from 'lucide-react'
import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { api } from '@/api'
import { providerInfo } from '@/core/providers/registry'
import { useAuth } from '../auth'
import { DeviceForm } from '../components/DeviceForm'
import { displayStatus, ErrorBox, Loading, Modal, PageHeader, StatusBadge } from '../components/ui'
import { fmtKm, timeAgo } from '../lib/format'
import { useAsync } from '../lib/useAsync'

export default function DevicesPage() {
  const { user } = useAuth()
  const nav = useNavigate()
  const fleet = useAsync(() => api.getFleet(), [], { intervalMs: 15000 })
  const clients = useAsync(() => api.listClients(), [])
  const [open, setOpen] = useState(false)
  const [q, setQ] = useState('')
  const isAdmin = user?.role === 'platform_admin'
  const clientName = (id: string) => clients.data?.find((c) => c.id === id)?.name ?? '—'

  const rows = (fleet.data ?? []).filter(({ device: d }) =>
    `${d.tagName} ${d.vehicle.plate ?? ''} ${d.externalId} ${d.tags.join(' ')} ${isAdmin ? clientName(d.clientId) : ''}`.toLowerCase().includes(q.toLowerCase()),
  )

  return (
    <>
      <PageHeader
        title="Dispositivos"
        subtitle={`${fleet.data?.length ?? 0} equipos registrados`}
        actions={
          <button className="btn-primary" onClick={() => setOpen(true)}>
            <Plus size={16} /> Registrar dispositivo
          </button>
        }
      />
      <div className="card overflow-hidden">
        <div className="border-b border-slate-200 p-3">
          <div className="relative max-w-sm">
            <Search size={16} className="absolute left-3 top-2.5 text-slate-400" />
            <input className="input pl-9" placeholder="Buscar…" value={q} onChange={(e) => setQ(e.target.value)} />
          </div>
        </div>
        <ErrorBox error={fleet.error} />
        {fleet.loading && !fleet.data ? (
          <Loading />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="px-4 py-3">Nombre / Patente</th>
                  {isAdmin && <th className="px-4 py-3">Cliente</th>}
                  <th className="px-4 py-3">Equipo</th>
                  <th className="px-4 py-3">Estado</th>
                  <th className="px-4 py-3">Último reporte</th>
                  <th className="px-4 py-3 text-right">Hoy</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {rows.map(({ device: d, snapshot: s }) => (
                  <tr key={d.id} className="cursor-pointer hover:bg-slate-50" onClick={() => nav(`/devices/${d.id}`)}>
                    <td className="px-4 py-3">
                      <Link to={`/devices/${d.id}`} className="font-medium text-slate-900 hover:text-brand-700">
                        {d.tagName}
                      </Link>
                      <div className="text-xs text-slate-500">
                        {[d.vehicle.plate !== d.tagName ? d.vehicle.plate : null, d.vehicle.brand, d.vehicle.model].filter(Boolean).join(' · ')}
                      </div>
                      {d.tags.length > 0 && (
                        <div className="mt-1 flex flex-wrap gap-1">
                          {d.tags.map((t) => (
                            <span key={t} className="rounded bg-slate-100 px-1.5 py-0.5 text-[11px] text-slate-600">
                              {t}
                            </span>
                          ))}
                        </div>
                      )}
                    </td>
                    {isAdmin && <td className="px-4 py-3 text-slate-600">{clientName(d.clientId)}</td>}
                    <td className="px-4 py-3">
                      <div className="text-slate-700">{providerInfo(d.providerId).vendor}</div>
                      <div className="font-mono text-xs text-slate-500">{d.externalId}</div>
                    </td>
                    <td className="px-4 py-3">
                      <StatusBadge status={displayStatus(s)} />
                    </td>
                    <td className="px-4 py-3 text-slate-600">{timeAgo(s.lastCommunication)}</td>
                    <td className="px-4 py-3 text-right text-slate-600">{fmtKm(s.todayMileageM)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
      {open && (
        <Modal title="Registrar dispositivo" onClose={() => setOpen(false)} wide>
          <DeviceForm
            clients={clients.data}
            fixedClientId={isAdmin ? undefined : user?.clientId}
            onCancel={() => setOpen(false)}
            onSubmit={async (d) => {
              const created = await api.createDevice(d)
              setOpen(false)
              nav(`/devices/${created.id}`)
            }}
          />
        </Modal>
      )}
    </>
  )
}
