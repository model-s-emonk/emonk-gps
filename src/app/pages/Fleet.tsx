import { Battery, Gauge, History, MapPin, Search, Settings2, Signal, X } from 'lucide-react'
import { useMemo, useState } from 'react'
import { Marker, Tooltip } from 'react-leaflet'
import { Link } from 'react-router-dom'
import { api, type FleetItem } from '@/api'
import { COUNTRIES } from '@/core/domain'
import { headingName } from '@/core/geo'
import { useAuth } from '../auth'
import { BaseMap, FitBounds, FlyTo, InvalidateSize, vehicleIcon } from '../components/map'
import { displayStatus, STATUS_STYLE, StatusBadge, type DisplayStatus } from '../components/ui'
import { fmtKm, timeAgo } from '../lib/format'
import { useAsync } from '../lib/useAsync'

const FILTERS: (DisplayStatus | 'all')[] = ['all', 'moving', 'idle', 'offline', 'sleep', 'off']

export default function FleetPage() {
  const { user } = useAuth()
  const fleet = useAsync(() => api.getFleet(), [], { intervalMs: 5000 })
  const clients = useAsync(() => (user?.role === 'platform_admin' ? api.listClients() : Promise.resolve([])), [])
  const [q, setQ] = useState('')
  const [filter, setFilter] = useState<DisplayStatus | 'all'>('all')
  const [clientFilter, setClientFilter] = useState('')
  const [selectedId, setSelectedId] = useState<string | null>(null)

  const items = fleet.data ?? []
  const counts = useMemo(() => {
    const scoped = items.filter((i) => !clientFilter || i.device.clientId === clientFilter)
    const c: Record<string, number> = { all: scoped.length }
    for (const i of scoped) {
      const s = displayStatus(i.snapshot)
      c[s] = (c[s] ?? 0) + 1
    }
    return c
  }, [items, clientFilter])

  const visible = items.filter((i) => {
    const s = displayStatus(i.snapshot)
    const text = `${i.device.tagName} ${i.device.vehicle.plate ?? ''} ${i.device.externalId} ${i.device.vehicle.driver ?? ''} ${i.device.tags.join(' ')}`.toLowerCase()
    return (filter === 'all' || s === filter) && (!clientFilter || i.device.clientId === clientFilter) && text.includes(q.toLowerCase())
  })
  const selected = items.find((i) => i.device.id === selectedId) ?? null
  const withPos = visible.filter((i) => i.snapshot.lastPosition)
  const clientName = (id: string) => clients.data?.find((c) => c.id === id)?.name

  return (
    <div className="flex h-full flex-col md:flex-row">
      <section className="flex max-h-[45vh] w-full shrink-0 flex-col border-r border-slate-200 bg-white md:max-h-none md:w-96">
        <div className="space-y-3 border-b border-slate-200 p-4">
          <div className="flex items-center justify-between">
            <h1 className="text-lg font-semibold">Flota</h1>
            <span className="text-xs text-slate-400">Actualiza cada 5 s</span>
          </div>
          <div className="relative">
            <Search size={16} className="absolute left-3 top-2.5 text-slate-400" />
            <input className="input pl-9" placeholder="Buscar patente, nombre, IMEI…" value={q} onChange={(e) => setQ(e.target.value)} />
          </div>
          {user?.role === 'platform_admin' && (
            <select className="input" value={clientFilter} onChange={(e) => setClientFilter(e.target.value)}>
              <option value="">Todos los clientes</option>
              {clients.data?.map((c) => (
                <option key={c.id} value={c.id}>
                  {COUNTRIES[c.country].flag} {c.name}
                </option>
              ))}
            </select>
          )}
          <div className="flex flex-wrap gap-1.5">
            {FILTERS.map((f) => (
              <button
                key={f}
                onClick={() => setFilter(f)}
                className={`rounded-full border px-2.5 py-1 text-xs transition ${filter === f ? 'border-slate-800 bg-slate-800 text-white' : 'border-slate-200 text-slate-600 hover:bg-slate-50'}`}
              >
                {f === 'all' ? 'Todos' : STATUS_STYLE[f].label} <span className="opacity-60">{counts[f] ?? 0}</span>
              </button>
            ))}
          </div>
        </div>
        <ul className="flex-1 divide-y divide-slate-100 overflow-y-auto">
          {fleet.loading && !fleet.data && <li className="p-4 text-sm text-slate-500">Cargando flota…</li>}
          {visible.map((i) => (
            <FleetRow key={i.device.id} item={i} active={i.device.id === selectedId} onClick={() => setSelectedId(i.device.id)} clientName={clientName(i.device.clientId)} />
          ))}
          {fleet.data && !visible.length && <li className="p-4 text-sm text-slate-500">Sin resultados.</li>}
        </ul>
      </section>

      <section className="relative min-h-[300px] flex-1">
        <BaseMap>
          <InvalidateSize />
          <FitBounds fitKey={`${clientFilter}|${filter}|${q}`} points={withPos.map((i) => [i.snapshot.lastPosition!.lat, i.snapshot.lastPosition!.lng])} />
          <FlyTo target={selected?.snapshot.lastPosition ? [selected.snapshot.lastPosition.lat, selected.snapshot.lastPosition.lng] : null} />
          {withPos.map((i) => {
            const p = i.snapshot.lastPosition!
            return (
              <Marker
                key={i.device.id}
                position={[p.lat, p.lng]}
                icon={vehicleIcon(displayStatus(i.snapshot), p.heading, i.device.tagName, i.device.id === selectedId)}
                eventHandlers={{ click: () => setSelectedId(i.device.id) }}
              >
                <Tooltip direction="top" offset={[0, -14]}>
                  {i.device.tagName} · {p.speedKmh} km/h
                </Tooltip>
              </Marker>
            )
          })}
        </BaseMap>
        {selected && <SelectedCard item={selected} onClose={() => setSelectedId(null)} />}
      </section>
    </div>
  )
}

function FleetRow({ item, active, onClick, clientName }: { item: FleetItem; active: boolean; onClick(): void; clientName?: string }) {
  const { device: d, snapshot: s } = item
  const st = displayStatus(s)
  return (
    <li>
      <button onClick={onClick} className={`w-full px-4 py-3 text-left transition ${active ? 'bg-brand-50' : 'hover:bg-slate-50'}`}>
        <div className="flex items-center justify-between gap-2">
          <span className="truncate font-medium text-slate-900">{d.tagName}</span>
          <StatusBadge status={st} />
        </div>
        <div className="mt-1 flex items-center justify-between text-xs text-slate-500">
          <span className="truncate">
            {[d.vehicle.brand, d.vehicle.model].filter(Boolean).join(' ') || d.model}
            {clientName && ` · ${clientName}`}
          </span>
          <span className="shrink-0">{st === 'moving' ? `${s.lastPosition?.speedKmh} km/h` : timeAgo(s.lastCommunication)}</span>
        </div>
      </button>
    </li>
  )
}

function SelectedCard({ item, onClose }: { item: FleetItem; onClose(): void }) {
  const { device: d, snapshot: s } = item
  const p = s.lastPosition
  return (
    <div className="card absolute bottom-4 left-4 right-4 z-[1000] p-4 md:left-auto md:right-4 md:top-4 md:bottom-auto md:w-80">
      <div className="flex items-start justify-between">
        <div>
          <div className="font-semibold text-slate-900">{d.tagName}</div>
          <div className="text-xs text-slate-500">
            {d.vehicle.plate && d.vehicle.plate !== d.tagName ? `${d.vehicle.plate} · ` : ''}IMEI {d.externalId}
          </div>
        </div>
        <button onClick={onClose} className="rounded p-1 text-slate-400 hover:bg-slate-100" aria-label="Cerrar">
          <X size={16} />
        </button>
      </div>
      <div className="mt-2">
        <StatusBadge status={displayStatus(s)} />
      </div>
      <dl className="mt-3 grid grid-cols-2 gap-x-3 gap-y-2 text-sm">
        <Info icon={<Gauge size={14} />} label="Velocidad" value={`${p?.speedKmh ?? 0} km/h ${p ? headingName(p.heading) : ''}`} />
        <Info icon={<MapPin size={14} />} label="Hoy" value={fmtKm(s.todayMileageM)} />
        <Info icon={<Battery size={14} />} label="Alimentación" value={s.externalVoltage ? `${s.externalVoltage} V` : `${s.batteryPct ?? '—'}%`} />
        <Info icon={<Signal size={14} />} label="Señal" value={s.signal != null ? `${s.signal}/31` : '—'} />
      </dl>
      <div className="mt-3 text-xs text-slate-500">
        Último reporte {timeAgo(s.lastCommunication)} · Contacto {s.acc ? 'encendido' : 'apagado'}
        {d.vehicle.driver && <> · Conductor: {d.vehicle.driver}</>}
      </div>
      <div className="mt-4 grid grid-cols-2 gap-2">
        <Link to={`/devices/${d.id}?tab=history`} className="btn-secondary">
          <History size={15} /> Historial
        </Link>
        <Link to={`/devices/${d.id}`} className="btn-primary">
          <Settings2 size={15} /> Detalle
        </Link>
      </div>
    </div>
  )
}

function Info({ icon, label, value }: { icon: React.ReactNode; label: string; value: string }) {
  return (
    <div>
      <dt className="flex items-center gap-1 text-xs text-slate-500">
        {icon} {label}
      </dt>
      <dd className="font-medium text-slate-800">{value}</dd>
    </div>
  )
}
