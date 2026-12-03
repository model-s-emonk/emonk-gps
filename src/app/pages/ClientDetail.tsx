import { ArrowLeft } from 'lucide-react'
import { Link, useParams } from 'react-router-dom'
import { api } from '@/api'
import { COUNTRIES } from '@/core/domain'
import { LogoInput } from '../components/ClientLogo'
import { UsersPanel } from '../components/UsersPanel'
import { displayStatus, ErrorBox, Loading, PageHeader, StatusBadge } from '../components/ui'
import { timeAgo } from '../lib/format'
import { useAsync } from '../lib/useAsync'

export default function ClientDetailPage() {
  const { id } = useParams()
  const client = useAsync(() => api.getClient(id!), [id])
  const fleet = useAsync(() => api.getFleet(id), [id])
  if (client.error) return <ErrorBox error={client.error} />
  if (!client.data) return <Loading />
  const c = client.data
  return (
    <>
      <Link to="/clients" className="mb-3 inline-flex items-center gap-1 text-sm text-slate-500 hover:text-slate-800">
        <ArrowLeft size={15} /> Clientes
      </Link>
      <PageHeader title={c.name} subtitle={`${COUNTRIES[c.country].flag} ${COUNTRIES[c.country].name} · ${COUNTRIES[c.country].taxIdLabel} ${c.taxId} · ${c.contactName} · ${c.contactEmail}${c.phone ? ` · ${c.phone}` : ''}`} />
      <div className="card mb-5 flex flex-wrap items-center justify-between gap-4 p-4">
        <div>
          <div className="font-semibold">Marca del cliente</div>
          <p className="text-xs text-slate-500">Los usuarios de {c.name} ven este logo en la plataforma en lugar del de Emonk.</p>
        </div>
        <LogoInput
          name={c.name}
          value={c.logoUrl}
          onChange={async (logoUrl) => {
            const updated = await api.updateClient(c.id, { logoUrl })
            client.setData({ ...updated })
          }}
        />
      </div>
      <div className="grid gap-5 lg:grid-cols-2">
        <UsersPanel clientId={c.id} />
        <div className="card overflow-hidden">
          <div className="border-b border-slate-200 px-4 py-3 font-semibold">Dispositivos ({fleet.data?.length ?? 0})</div>
          {fleet.loading ? (
            <Loading />
          ) : (
            <ul className="divide-y divide-slate-100 text-sm">
              {fleet.data?.map(({ device: d, snapshot: s }) => (
                <li key={d.id}>
                  <Link to={`/devices/${d.id}`} className="flex items-center justify-between px-4 py-2.5 hover:bg-slate-50">
                    <div>
                      <div className="font-medium">{d.tagName}</div>
                      <div className="font-mono text-xs text-slate-500">{d.externalId}</div>
                    </div>
                    <div className="text-right">
                      <StatusBadge status={displayStatus(s)} />
                      <div className="mt-0.5 text-xs text-slate-500">{timeAgo(s.lastCommunication)}</div>
                    </div>
                  </Link>
                </li>
              ))}
              {fleet.data && !fleet.data.length && <li className="px-4 py-3 text-slate-500">Sin dispositivos.</li>}
            </ul>
          )}
        </div>
      </div>
    </>
  )
}
