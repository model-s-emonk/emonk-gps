import { Plus } from 'lucide-react'
import { useState } from 'react'
import { api } from '@/api'
import { ROLE_LABELS, type Role } from '@/core/domain'
import { useAuth } from '../auth'
import { fmtDateTime } from '../lib/format'
import { useAsync } from '../lib/useAsync'
import { ErrorBox, Field, Loading, Modal } from './ui'

export function UsersPanel({ clientId }: { clientId: string }) {
  const { user: me } = useAuth()
  const users = useAsync(() => api.listUsers(clientId), [clientId])
  const [open, setOpen] = useState(false)
  return (
    <div className="card overflow-hidden">
      <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3">
        <h2 className="font-semibold">Usuarios</h2>
        <button className="btn-secondary py-1.5" onClick={() => setOpen(true)}>
          <Plus size={15} /> Nuevo usuario
        </button>
      </div>
      <ErrorBox error={users.error} />
      {users.loading && !users.data ? (
        <Loading />
      ) : (
        <table className="w-full text-sm">
          <thead className="bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-500">
            <tr>
              <th className="px-4 py-2.5">Nombre</th>
              <th className="px-4 py-2.5">Rol</th>
              <th className="hidden px-4 py-2.5 sm:table-cell">Creado</th>
              <th className="px-4 py-2.5 text-right">Activo</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {users.data?.map((u) => (
              <tr key={u.id}>
                <td className="px-4 py-2.5">
                  <div className="font-medium">{u.name}</div>
                  <div className="text-xs text-slate-500">{u.email}</div>
                </td>
                <td className="px-4 py-2.5 text-slate-600">{ROLE_LABELS[u.role]}</td>
                <td className="hidden px-4 py-2.5 text-slate-500 sm:table-cell">{fmtDateTime(u.createdAt)}</td>
                <td className="px-4 py-2.5 text-right">
                  <input
                    type="checkbox"
                    className="h-4 w-4 accent-teal-600"
                    checked={u.active}
                    disabled={u.id === me?.id}
                    onChange={async (e) => {
                      await api.updateUser(u.id, { active: e.target.checked })
                      users.reload(true)
                    }}
                  />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {open && (
        <NewUserModal
          clientId={clientId}
          onClose={() => setOpen(false)}
          onCreated={() => {
            setOpen(false)
            users.reload(true)
          }}
        />
      )}
    </div>
  )
}

function NewUserModal({ clientId, onClose, onCreated }: { clientId: string; onClose(): void; onCreated(): void }) {
  const [f, setF] = useState({ name: '', email: '', role: 'client_user' as Role })
  const [error, setError] = useState<string>()
  return (
    <Modal title="Nuevo usuario" onClose={onClose}>
      <form
        className="space-y-3"
        onSubmit={async (e) => {
          e.preventDefault()
          try {
            await api.createUser({ ...f, clientId })
            onCreated()
          } catch (err) {
            setError((err as Error).message)
          }
        }}
      >
        <Field label="Nombre">
          <input className="input" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} required />
        </Field>
        <Field label="Email">
          <input className="input" type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} required />
        </Field>
        <Field label="Rol">
          <select className="input" value={f.role} onChange={(e) => setF({ ...f, role: e.target.value as Role })}>
            <option value="client_user">{ROLE_LABELS.client_user} (ve flota y registra equipos)</option>
            <option value="client_admin">{ROLE_LABELS.client_admin} (además gestiona usuarios)</option>
          </select>
        </Field>
        <p className="text-xs text-slate-500">En producción se envía una invitación por email (Cognito) para que defina su contraseña.</p>
        <ErrorBox error={error} />
        <div className="flex justify-end gap-2">
          <button type="button" className="btn-secondary" onClick={onClose}>
            Cancelar
          </button>
          <button className="btn-primary">Crear usuario</button>
        </div>
      </form>
    </Modal>
  )
}
