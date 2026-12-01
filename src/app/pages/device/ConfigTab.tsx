import { CheckCircle2, Send, Trash2, XCircle } from 'lucide-react'
import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { api } from '@/api'
import { COUNTRIES, type Device } from '@/core/domain'
import { providerInfo } from '@/core/providers/registry'
import type { CommandDefinition } from '@/core/providers/types'
import { useAuth } from '../../auth'
import { ErrorBox, Field, Loading } from '../../components/ui'
import { fmtDateTime } from '../../lib/format'
import { useAsync } from '../../lib/useAsync'

export default function ConfigTab({ device, onChange }: { device: Device; onChange(d: Device): void }) {
  return (
    <div className="grid gap-5 lg:grid-cols-2">
      <GeneralForm device={device} onChange={onChange} />
      <Commands device={device} />
    </div>
  )
}

function GeneralForm({ device, onChange }: { device: Device; onChange(d: Device): void }) {
  const { user } = useAuth()
  const nav = useNavigate()
  const clients = useAsync(() => (user?.role === 'platform_admin' ? api.listClients() : Promise.resolve([])), [])
  const [f, setF] = useState({
    tagName: device.tagName,
    tags: device.tags.join(', '),
    clientId: device.clientId,
    plate: device.vehicle.plate ?? '',
    brand: device.vehicle.brand ?? '',
    model: device.vehicle.model ?? '',
    year: device.vehicle.year?.toString() ?? '',
    color: device.vehicle.color ?? '',
    driver: device.vehicle.driver ?? '',
    speedLimitKmh: device.settings.speedLimitKmh,
    reportIntervalSec: device.settings.reportIntervalSec,
    stopThresholdMin: device.settings.stopThresholdMin,
  })
  const [msg, setMsg] = useState<string>()
  const [error, setError] = useState<string>()
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value })

  return (
    <form
      className="card space-y-5 p-5"
      onSubmit={async (e) => {
        e.preventDefault()
        setError(undefined)
        try {
          const d = await api.updateDevice(device.id, {
            tagName: f.tagName.trim(),
            tags: f.tags.split(',').map((t) => t.trim()).filter(Boolean),
            clientId: f.clientId,
            vehicle: {
              plate: f.plate.toUpperCase() || undefined,
              brand: f.brand || undefined,
              model: f.model || undefined,
              year: f.year ? Number(f.year) : undefined,
              color: f.color || undefined,
              driver: f.driver || undefined,
            },
            settings: {
              ...device.settings,
              // Al mover el equipo a un cliente de otro país, adopta su zona horaria
              timezone: (() => {
                const c = clients.data?.find((x) => x.id === f.clientId)
                return c && f.clientId !== device.clientId ? COUNTRIES[c.country].timezone : device.settings.timezone
              })(),
              speedLimitKmh: Number(f.speedLimitKmh), reportIntervalSec: Number(f.reportIntervalSec), stopThresholdMin: Number(f.stopThresholdMin) },
          })
          onChange({ ...d })
          setMsg('Cambios guardados')
          setTimeout(() => setMsg(undefined), 2500)
        } catch (err) {
          setError((err as Error).message)
        }
      }}
    >
      <h2 className="font-semibold">Datos del dispositivo</h2>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Nombre visible (tag)" className="col-span-2">
          <input className="input" value={f.tagName} onChange={set('tagName')} required />
        </Field>
        <Field label="Etiquetas" className="col-span-2">
          <input className="input" value={f.tags} onChange={set('tags')} />
        </Field>
        {user?.role === 'platform_admin' && (
          <Field label="Cliente" className="col-span-2">
            <select className="input" value={f.clientId} onChange={set('clientId')}>
              {clients.data?.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} ({c.country})
                </option>
              ))}
            </select>
          </Field>
        )}
        <Field label="Patente">
          <input className="input uppercase" value={f.plate} onChange={set('plate')} />
        </Field>
        <Field label="Conductor">
          <input className="input" value={f.driver} onChange={set('driver')} />
        </Field>
        <Field label="Marca">
          <input className="input" value={f.brand} onChange={set('brand')} />
        </Field>
        <Field label="Modelo">
          <input className="input" value={f.model} onChange={set('model')} />
        </Field>
        <Field label="Año">
          <input className="input" type="number" value={f.year} onChange={set('year')} />
        </Field>
        <Field label="Color">
          <input className="input" value={f.color} onChange={set('color')} />
        </Field>
      </div>
      <h2 className="pt-2 font-semibold">Reglas de la plataforma</h2>
      <div className="grid grid-cols-3 gap-3">
        <Field label="Límite velocidad (km/h)">
          <input className="input" type="number" min={10} max={200} value={f.speedLimitKmh} onChange={set('speedLimitKmh')} />
        </Field>
        <Field label="Intervalo reporte (s)">
          <input className="input" type="number" min={5} value={f.reportIntervalSec} onChange={set('reportIntervalSec')} />
        </Field>
        <Field label="Parada mínima (min)">
          <input className="input" type="number" min={1} value={f.stopThresholdMin} onChange={set('stopThresholdMin')} />
        </Field>
      </div>
      <ErrorBox error={error} />
      <div className="flex items-center justify-between gap-2">
        {user?.role !== 'client_user' ? (
          <button
            type="button"
            className="btn text-red-600 hover:bg-red-50"
            onClick={async () => {
              if (!confirm(`¿Eliminar "${device.tagName}" de la plataforma? El equipo seguirá existiendo en el proveedor.`)) return
              await api.deleteDevice(device.id)
              nav('/devices')
            }}
          >
            <Trash2 size={15} /> Eliminar
          </button>
        ) : (
          <span />
        )}
        <div className="flex items-center gap-3">
          {msg && <span className="text-sm text-green-700">{msg}</span>}
          <button className="btn-primary">Guardar cambios</button>
        </div>
      </div>
    </form>
  )
}

function Commands({ device }: { device: Device }) {
  const { user } = useAuth()
  const provider = providerInfo(device.providerId)
  const log = useAsync(() => api.listCommands(device.id), [device.id])
  const [active, setActive] = useState<CommandDefinition>(provider.commands[0])
  const [params, setParams] = useState<Record<string, string | number>>(() => defaults(provider.commands[0]))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  const blocked = active.dangerous && user?.role === 'client_user'

  return (
    <div className="card p-5">
      <h2 className="font-semibold">Comandos remotos</h2>
      <p className="mt-1 text-xs text-slate-500">
        Catálogo de {provider.vendor}. El comando genérico se traduce al formato nativo del fabricante.
      </p>
      <div className="mt-4 flex flex-wrap gap-1.5">
        {provider.commands.map((c) => (
          <button
            key={c.key}
            onClick={() => {
              setActive(c)
              setParams(defaults(c))
              setError(undefined)
            }}
            className={`rounded-full border px-3 py-1.5 text-xs ${active.key === c.key ? 'border-brand-600 bg-brand-50 text-brand-700' : 'border-slate-200 hover:bg-slate-50'}`}
          >
            {c.label}
          </button>
        ))}
      </div>
      <form
        className="mt-4 space-y-3 rounded-lg bg-slate-50 p-4"
        onSubmit={async (e) => {
          e.preventDefault()
          if (active.dangerous && !confirm(`¿Enviar "${active.label}" a ${device.tagName}?`)) return
          setBusy(true)
          setError(undefined)
          try {
            await api.sendCommand(device.id, active.key, params)
            await log.reload(true)
          } catch (err) {
            setError((err as Error).message)
          } finally {
            setBusy(false)
          }
        }}
      >
        <p className="text-sm text-slate-600">{active.description}</p>
        {active.params.map((p) => (
          <Field key={p.key} label={`${p.label}${p.unit ? ` (${p.unit})` : ''}`}>
            {p.type === 'select' ? (
              <select className="input" value={params[p.key]} onChange={(e) => setParams({ ...params, [p.key]: e.target.value })}>
                {p.options!.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
            ) : (
              <input
                className="input"
                type={p.type}
                min={p.min}
                max={p.max}
                required
                value={params[p.key] ?? ''}
                onChange={(e) => setParams({ ...params, [p.key]: p.type === 'number' ? Number(e.target.value) : e.target.value })}
              />
            )}
          </Field>
        ))}
        <div className="flex items-center justify-between gap-2 text-xs text-slate-500">
          <span>
            Payload: <code className="rounded bg-white px-1.5 py-0.5 text-slate-800">{safeBuild(active, params)}</code>
          </span>
          <button className={active.dangerous ? 'btn-danger' : 'btn-primary'} disabled={busy || blocked}>
            <Send size={14} /> {busy ? 'Enviando…' : 'Enviar'}
          </button>
        </div>
        {blocked && <p className="text-xs text-amber-700">Solo un administrador puede enviar este comando.</p>}
        <ErrorBox error={error} />
      </form>

      <h3 className="mt-6 text-sm font-semibold">Historial de comandos</h3>
      {log.loading && !log.data ? (
        <Loading />
      ) : (
        <ul className="mt-2 divide-y divide-slate-100 text-sm">
          {log.data?.map((c) => (
            <li key={c.id} className="flex items-start gap-2 py-2">
              {c.status === 'failed' ? <XCircle size={16} className="mt-0.5 text-red-500" /> : <CheckCircle2 size={16} className="mt-0.5 text-green-600" />}
              <div className="min-w-0 flex-1">
                <div className="flex justify-between gap-2">
                  <code className="truncate text-slate-800">{c.rawPayload}</code>
                  <span className="shrink-0 text-xs text-slate-500">{fmtDateTime(c.createdAt)}</span>
                </div>
                <div className="text-xs text-slate-500">
                  {c.createdBy} · {c.response}
                </div>
              </div>
            </li>
          ))}
          {log.data && !log.data.length && <li className="py-2 text-slate-500">Aún no se han enviado comandos.</li>}
        </ul>
      )}
    </div>
  )
}

function defaults(c: CommandDefinition) {
  return Object.fromEntries(c.params.map((p) => [p.key, p.default ?? ''])) as Record<string, string | number>
}

function safeBuild(c: CommandDefinition, p: Record<string, string | number>) {
  try {
    return c.build(p) || '—'
  } catch {
    return '—'
  }
}
