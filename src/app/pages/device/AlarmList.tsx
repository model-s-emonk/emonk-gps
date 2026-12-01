import { AlertTriangle } from 'lucide-react'
import { api } from '@/api'
import { ALARM_LABELS, type AlarmEvent, type AlarmType } from '@/core/domain'
import { ErrorBox, Loading } from '../../components/ui'
import { fmtDateTime } from '../../lib/format'
import { useAsync } from '../../lib/useAsync'

export const ALARM_COLOR: Record<AlarmType, string> = {
  sos: 'bg-red-100 text-red-800',
  overspeed: 'bg-amber-100 text-amber-800',
  low_battery: 'bg-amber-100 text-amber-800',
  power_cut: 'bg-orange-100 text-orange-800',
  vibration: 'bg-yellow-100 text-yellow-800',
  light: 'bg-yellow-100 text-yellow-800',
  geofence_enter: 'bg-sky-100 text-sky-800',
  geofence_exit: 'bg-orange-100 text-orange-800',
  unknown: 'bg-slate-100 text-slate-700',
}

export function AlarmBadge({ type }: { type: AlarmType }) {
  return <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium ${ALARM_COLOR[type]}`}>{ALARM_LABELS[type]}</span>
}

export function AlarmTable({ alarms, deviceName }: { alarms: AlarmEvent[]; deviceName?: (id: string) => string }) {
  if (!alarms.length)
    return (
      <div className="flex items-center gap-2 p-6 text-sm text-slate-500">
        <AlertTriangle size={16} /> Sin alarmas en el período.
      </div>
    )
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead className="bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-500">
          <tr>
            <th className="px-4 py-3">Fecha</th>
            {deviceName && <th className="px-4 py-3">Vehículo</th>}
            <th className="px-4 py-3">Tipo</th>
            <th className="px-4 py-3">Velocidad</th>
            <th className="px-4 py-3">Ubicación</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {alarms.map((a) => (
            <tr key={a.id}>
              <td className="whitespace-nowrap px-4 py-3 text-slate-600">{fmtDateTime(a.ts)}</td>
              {deviceName && <td className="px-4 py-3 font-medium">{deviceName(a.deviceId)}</td>}
              <td className="px-4 py-3">
                <AlarmBadge type={a.type} />
              </td>
              <td className="px-4 py-3 text-slate-600">{a.speedKmh != null ? `${a.speedKmh} km/h` : '—'}</td>
              <td className="px-4 py-3">
                {a.lat != null ? (
                  <a className="text-brand-700 hover:underline" target="_blank" rel="noreferrer" href={`https://www.google.com/maps?q=${a.lat},${a.lng}`}>
                    {a.lat.toFixed(4)}, {a.lng!.toFixed(4)}
                  </a>
                ) : (
                  '—'
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

export default function AlarmList({ deviceId }: { deviceId: string }) {
  const res = useAsync(() => api.getAlarms({ from: new Date(Date.now() - 7 * 86400_000).toISOString(), to: new Date().toISOString() }, deviceId), [deviceId])
  return (
    <div className="card overflow-hidden">
      <div className="border-b border-slate-200 px-4 py-3 text-sm font-medium">Últimos 7 días</div>
      <ErrorBox error={res.error} />
      {res.loading ? <Loading /> : <AlarmTable alarms={res.data ?? []} />}
    </div>
  )
}
