import { Plus } from 'lucide-react'
import { BrandFields, ClientLogo, cleanBrand } from '../components/ClientLogo'
import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { api, type NewClient } from '@/api'
import { COUNTRIES, type CountryCode } from '@/core/domain'
import { ErrorBox, Field, Loading, Modal, PageHeader } from '../components/ui'
import { useAsync } from '../lib/useAsync'

export default function ClientsPage() {
  const nav = useNavigate()
  const data = useAsync(() => Promise.all([api.listClients(), api.listDevices(), api.listUsers()]), [])
  const [open, setOpen] = useState(false)
  const [clients, devices, users] = data.data ?? [[], [], []]
  return (
    <>
      <PageHeader
        title="Clientes"
        subtitle="Empresas que usan la plataforma"
        actions={
          <button className="btn-primary" onClick={() => setOpen(true)}>
            <Plus size={16} /> Nuevo cliente
          </button>
        }
      />
      <ErrorBox error={data.error} />
      {data.loading ? (
        <Loading />
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {clients.map((c) => (
            <Link key={c.id} to={`/clients/${c.id}`} className="card p-5 transition hover:border-brand-500 hover:shadow">
              <div className="flex items-start gap-3">
                <ClientLogo client={c} className="h-10 w-16 shrink-0" />
                <div className="min-w-0">
                  <div className="truncate font-semibold">{c.name}</div>
                  <div className="text-xs text-slate-500">
                    {COUNTRIES[c.country].flag} {COUNTRIES[c.country].name} · {COUNTRIES[c.country].taxIdLabel} {c.taxId}
                  </div>
                </div>
              </div>
              <div className="mt-4 flex gap-6 text-sm">
                <div>
                  <div className="text-lg font-semibold">{devices.filter((d) => d.clientId === c.id).length}</div>
                  <div className="text-xs text-slate-500">Dispositivos</div>
                </div>
                <div>
                  <div className="text-lg font-semibold">{users.filter((u) => u.clientId === c.id).length}</div>
                  <div className="text-xs text-slate-500">Usuarios</div>
                </div>
              </div>
              <div className="mt-3 truncate text-xs text-slate-500">
                {c.contactName} · {c.contactEmail}
              </div>
            </Link>
          ))}
        </div>
      )}
      {open && (
        <NewClientModal
          onClose={() => setOpen(false)}
          onCreated={(id) => nav(`/clients/${id}`)}
        />
      )}
    </>
  )
}

function NewClientModal({ onClose, onCreated }: { onClose(): void; onCreated(id: string): void }) {
  const [f, setF] = useState<NewClient>({ name: '', country: 'CL', taxId: '', contactName: '', contactEmail: '', phone: '' })
  const [adminEmail, setAdminEmail] = useState('')
  const [error, setError] = useState<string>()
  const set = (k: keyof NewClient) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value })
  return (
    <Modal title="Nuevo cliente" onClose={onClose} wide>
      <form
        className="space-y-3"
        onSubmit={async (e) => {
          e.preventDefault()
          try {
            const c = await api.createClient(cleanBrand(f))
            if (adminEmail) await api.createUser({ clientId: c.id, name: f.contactName || adminEmail, email: adminEmail, role: 'client_admin' })
            onCreated(c.id)
          } catch (err) {
            setError((err as Error).message)
          }
        }}
      >
        <Field label="Razón social">
          <input className="input" value={f.name} onChange={set('name')} required />
        </Field>
        <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
          <BrandFields value={f} onChange={(patch) => setF((prev) => ({ ...prev, ...patch }))} />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Field label="País">
            <select className="input" value={f.country} onChange={(e) => setF({ ...f, country: e.target.value as CountryCode })}>
              {(Object.keys(COUNTRIES) as CountryCode[]).map((k) => (
                <option key={k} value={k}>
                  {COUNTRIES[k].flag} {COUNTRIES[k].name}
                </option>
              ))}
            </select>
          </Field>
          <Field label={COUNTRIES[f.country].taxIdLabel}>
            <input className="input" value={f.taxId} onChange={set('taxId')} placeholder={COUNTRIES[f.country].taxIdHint} required />
          </Field>
          <Field label="Teléfono">
            <input className="input" value={f.phone} onChange={set('phone')} />
          </Field>
          <Field label="Contacto">
            <input className="input" value={f.contactName} onChange={set('contactName')} required />
          </Field>
          <Field label="Email contacto">
            <input className="input" type="email" value={f.contactEmail} onChange={set('contactEmail')} required />
          </Field>
        </div>
        <Field label="Email del administrador inicial (opcional)">
          <input className="input" type="email" value={adminEmail} onChange={(e) => setAdminEmail(e.target.value)} placeholder="Se crea un usuario administrador del cliente" />
        </Field>
        <ErrorBox error={error} />
        <div className="flex justify-end gap-2">
          <button type="button" className="btn-secondary" onClick={onClose}>
            Cancelar
          </button>
          <button className="btn-primary">Crear cliente</button>
        </div>
      </form>
    </Modal>
  )
}
