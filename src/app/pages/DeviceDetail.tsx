import { ArrowLeft, Battery, Clock, Gauge, MapPin, Navigation, Route, Signal, Zap } from 'lucide-react'
import { Marker } from 'react-leaflet'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import { api } from '@/api'
import { headingName } from '@/core/geo'
import { providerInfo } from '@/core/providers/registry'
import { BaseMap, vehicleIcon, FlyTo } from '../components/map'
import { displayStatus, ErrorBox, Loading, Stat, StatusBadge } from '../components/ui'
import { fmtDateTime, fmtKm, timeAgo } from '../lib/format'
import { useAsync } from '../lib/useAsync'
import HistoryTab from './device/HistoryTab'
import ConfigTab from './device/ConfigTab'
import AlarmList from './device/AlarmList'
import StatusCard from './device/StatusCard'

const TABS = [
  { key: 'summary', label: 'Resumen' },
  { key: 'history', label: 'Historial' },
  { key: 'alarms', label: 'Alarmas' },
  { key: 'config', label: 'Configuración' },
] as const

export default function DeviceDetailPage() {
  const { id } = useParams()
  const [params, setParams] = useSearchParams()
  const tab = params.get('tab') ?? 'summary'
  const device = useAsync(() => api.getDevice(id!), [id])

  if (device.error) return <ErrorBox error={device.error} />
  if (!device.data) return <Loading />
  const d = device.data

  return (
    <>
      <Link to="/devices" className="mb-3 inline-flex items-center gap-1 text-sm text-slate-500 hover:text-slate-800">
        <ArrowLeft size={15} /> Dispositivos
      </Link>
      <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold text-slate-900">{d.tagName}</h1>
          <p className="mt-1 text-sm text-slate-500">
            {[d.vehicle.plate, d.vehicle.brand, d.vehicle.model, d.vehicle.year].filter(Boolean).join(' · ')}
            {d.vehicle.plate ? ' — ' : ''}
            {providerInfo(d.providerId).vendor} {d.model} · IMEI <span className="font-mono">{d.externalId}</span>
          </p>
        </div>
      </div>
      <div className="mb-5 flex gap-1 overflow-x-auto border-b border-slate-200">
        {TABS.map((t) => (
          <button
            key={t.key}
            onClick={() => setParams({ tab: t.key }, { replace: true })}
            className={`-mb-px whitespace-nowrap border-b-2 px-4 py-2 text-sm font-medium transition ${tab === t.key ? 'border-brand-600 text-brand-700' : 'border-transparent text-slate-500 hover:text-slate-800'}`}
          >
            {t.label}
          </button>
        ))}
      </div>
      {tab === 'summary' && <SummaryTab deviceId={d.id} tagName={d.tagName} />}
      {tab === 'history' && <HistoryTab device={d} />}
      {tab === 'alarms' && <AlarmList deviceId={d.id} />}
      {tab === 'config' && <ConfigTab device={d} onChange={(nd) => device.setData(nd)} />}
    </>
  )
}

function SummaryTab({ deviceId, tagName }: { deviceId: string; tagName: string }) {
  const snap = useAsync(() => api.getSnapshot(deviceId), [deviceId], { intervalMs: 5000 })
  if (snap.error) return <ErrorBox error={snap.error} />
  if (!snap.data) return <Loading />
  const s = snap.data
  const p = s.lastPosition
  const st = displayStatus(s)
  return (
    <div className="grid gap-5 lg:grid-cols-3">
      <div className="card overflow-hidden lg:col-span-2">
        <div className="h-[420px]">
          {p ? (
            <BaseMap center={[p.lat, p.lng]} zoom={15}>
              <FlyTo target={[p.lat, p.lng]} />
              <Marker position={[p.lat, p.lng]} icon={vehicleIcon(st, p.heading, tagName)} />
            </BaseMap>
          ) : (
            <div className="flex h-full items-center justify-center text-sm text-slate-500">El equipo aún no reporta posición.</div>
          )}
        </div>
        {p && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 px-4 py-3 text-sm">
            <span className="text-slate-600">
              {p.lat.toFixed(5)}, {p.lng.toFixed(5)} · fuente {p.source.toUpperCase()}
            </span>
            <a className="text-brand-700 hover:underline" target="_blank" rel="noreferrer" href={`https://www.google.com/maps?q=${p.lat},${p.lng}`}>
              Abrir en Google Maps
            </a>
          </div>
        )}
      </div>
      <div className="space-y-3">
        <div className="card p-4">
          <div className="flex items-center justify-between">
            <StatusBadge status={st} />
            <span className="text-xs text-slate-500">Actualizado {timeAgo(s.lastCommunication)}</span>
          </div>
          <div className="mt-2 text-xs text-slate-500">Última posición: {fmtDateTime(p?.ts)}</div>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Stat label="Velocidad" value={`${p?.speedKmh ?? 0} km/h`} icon={<Gauge size={18} />} />
          <Stat label="Rumbo" value={p ? `${headingName(p.heading)} ${p.heading}°` : '—'} icon={<Navigation size={18} />} />
          <Stat label="Recorrido hoy" value={fmtKm(s.todayMileageM)} icon={<Route size={18} />} />
          <Stat label="Odómetro" value={fmtKm(s.totalMileageM)} icon={<MapPin size={18} />} />
          <Stat label="Voltaje externo" value={s.externalVoltage ? `${s.externalVoltage} V` : '—'} icon={<Zap size={18} />} />
          <Stat label="Batería interna" value={s.batteryPct != null ? `${s.batteryPct}%` : '—'} icon={<Battery size={18} />} />
          <Stat label="Señal GSM" value={s.signal != null ? `${s.signal}/31` : '—'} icon={<Signal size={18} />} />
          <Stat label="Contacto (ACC)" value={s.acc ? 'Encendido' : 'Apagado'} icon={<Clock size={18} />} />
        </div>
        {s.extra && (
          <div className="card p-4 text-xs">
            <div className="mb-2 font-medium text-slate-700">Datos del proveedor</div>
            <dl className="space-y-1">
              {Object.entries(s.extra).map(([k, v]) => (
                <div key={k} className="flex justify-between gap-3">
                  <dt className="text-slate-500">{k}</dt>
                  <dd className="truncate font-mono text-slate-700">{String(v ?? '—')}</dd>
                </div>
              ))}
            </dl>
          </div>
        )}
      </div>
      <div className="lg:col-span-3">
        <StatusCard deviceId={deviceId} onRefresh={() => snap.reload(true)} />
      </div>
    </div>
  )
}
