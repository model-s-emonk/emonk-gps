import { useState } from 'react'
import { api, type NewDevice } from '@/api'
import { COUNTRIES, type Client } from '@/core/domain'
import { PROVIDERS, providerInfo } from '@/core/providers/registry'
import { useAsync } from '../lib/useAsync'
import { ErrorBox, Field } from './ui'

export function DeviceForm({
  clients,
  fixedClientId,
  onSubmit,
  onCancel,
}: {
  clients?: Client[]
  fixedClientId?: string | null
  onSubmit(d: NewDevice): Promise<void>
  onCancel(): void
}) {
  const [f, setF] = useState({
    clientId: fixedClientId ?? clients?.[0]?.id ?? '',
    providerId: PROVIDERS[0].id,
    externalId: '',
    model: PROVIDERS[0].models[0],
    tagName: '',
    tags: '',
    plate: '',
    brand: '',
    vmodel: '',
    year: '',
    color: '',
    driver: '',
    simIccid: '',
  })
  const [error, setError] = useState<string>()
  const [busy, setBusy] = useState(false)
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value })
  const provider = providerInfo(f.providerId)
  // Con el servidor local y un proveedor real se puede elegir el equipo desde la cuenta del proveedor
  const available = useAsync(() => api.listProviderDevices(f.providerId).catch(() => []), [f.providerId])
  const models = f.model && !provider.models.includes(f.model) ? [f.model, ...provider.models] : provider.models
  const country = clients?.find((c) => c.id === f.clientId)?.country ?? 'CL'

  return (
    <form
      className="space-y-4"
      onSubmit={async (e) => {
        e.preventDefault()
        setBusy(true)
        setError(undefined)
        try {
          await onSubmit({
            clientId: f.clientId,
            providerId: f.providerId,
            externalId: f.externalId.trim(),
            model: f.model,
            tagName: f.tagName.trim() || f.plate.trim().toUpperCase(),
            tags: f.tags.split(',').map((t) => t.trim()).filter(Boolean),
            simIccid: f.simIccid || undefined,
            vehicle: {
              plate: f.plate.trim().toUpperCase() || undefined,
              brand: f.brand || undefined,
              model: f.vmodel || undefined,
              year: f.year ? Number(f.year) : undefined,
              color: f.color || undefined,
              driver: f.driver || undefined,
            },
          })
        } catch (err) {
          setError((err as Error).message)
        } finally {
          setBusy(false)
        }
      }}
    >
      <fieldset className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <legend className="mb-2 text-sm font-semibold text-slate-700">Equipo GPS</legend>
        {clients && !fixedClientId && (
          <Field label="Cliente" className="sm:col-span-2">
            <select className="input" value={f.clientId} onChange={set('clientId')} required>
              {clients.map((c) => (
                <option key={c.id} value={c.id}>
                  {COUNTRIES[c.country].flag} {c.name}
                </option>
              ))}
            </select>
          </Field>
        )}
        <Field label="Fabricante / proveedor">
          <select className="input" value={f.providerId} onChange={(e) => setF({ ...f, providerId: e.target.value, model: providerInfo(e.target.value).models[0] })}>
            {PROVIDERS.map((p) => (
              <option key={p.id} value={p.id}>
                {p.vendor}
              </option>
            ))}
          </select>
        </Field>
        {!!available.data?.length && (
          <Field label={`Equipos disponibles en la cuenta de ${provider.vendor} (${available.data.length})`} className="sm:col-span-2">
            <select
              className="input"
              value=""
              onChange={(e) => {
                const d = available.data!.find((x) => x.externalId === e.target.value)
                if (!d) return
                setF((prev) => ({
                  ...prev,
                  externalId: d.externalId,
                  model: d.model || prev.model,
                  plate: prev.plate || d.plate || '',
                  tagName: prev.tagName || d.name || '',
                }))
              }}
            >
              <option value="">Elegir para completar IMEI, modelo y nombre…</option>
              {available.data.map((d) => (
                <option key={d.externalId} value={d.externalId}>
                  {d.externalId} · {d.name ?? 'sin nombre'}
                  {d.plate ? ` · ${d.plate}` : ''} · {d.connectivity === 'online' ? 'en línea' : 'desconectado'}
                </option>
              ))}
            </select>
          </Field>
        )}
        <Field label="Modelo">
          <select className="input" value={f.model} onChange={set('model')}>
            {models.map((m) => (
              <option key={m}>{m}</option>
            ))}
          </select>
        </Field>
        <Field label="IMEI">
          <input className="input font-mono" inputMode="numeric" placeholder="860000000000123" value={f.externalId} onChange={set('externalId')} required />
        </Field>
        <Field label="ICCID SIM (opcional)">
          <input className="input font-mono" value={f.simIccid} onChange={set('simIccid')} />
        </Field>
      </fieldset>

      <fieldset className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <legend className="mb-2 text-sm font-semibold text-slate-700">Identificación</legend>
        <Field label="Patente">
          <input className="input uppercase" placeholder={COUNTRIES[country].plateHint} value={f.plate} onChange={set('plate')} />
        </Field>
        <Field label="Nombre visible (tag)">
          <input className="input" placeholder="Si se deja vacío se usa la patente" value={f.tagName} onChange={set('tagName')} />
        </Field>
        <Field label="Etiquetas (separadas por coma)" className="sm:col-span-2">
          <input className="input" placeholder="Reparto, Zona norte" value={f.tags} onChange={set('tags')} />
        </Field>
      </fieldset>

      <fieldset className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        <legend className="mb-2 text-sm font-semibold text-slate-700">Vehículo (opcional)</legend>
        <Field label="Marca">
          <input className="input" value={f.brand} onChange={set('brand')} />
        </Field>
        <Field label="Modelo">
          <input className="input" value={f.vmodel} onChange={set('vmodel')} />
        </Field>
        <Field label="Año">
          <input className="input" type="number" min={1980} max={2030} value={f.year} onChange={set('year')} />
        </Field>
        <Field label="Color">
          <input className="input" value={f.color} onChange={set('color')} />
        </Field>
        <Field label="Conductor" className="col-span-2">
          <input className="input" value={f.driver} onChange={set('driver')} />
        </Field>
      </fieldset>

      <ErrorBox error={error} />
      <div className="flex justify-end gap-2 pt-2">
        <button type="button" className="btn-secondary" onClick={onCancel}>
          Cancelar
        </button>
        <button className="btn-primary" disabled={busy}>
          {busy ? 'Registrando…' : 'Registrar dispositivo'}
        </button>
      </div>
    </form>
  )
}
