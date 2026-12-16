import { RefreshCw } from 'lucide-react'
import { api } from '@/api'
import type { DeviceStatusItem } from '@/core/domain'
import { ErrorBox } from '../../components/ui'
import { fmtDateTime, timeAgo } from '../../lib/format'
import { useAsync } from '../../lib/useAsync'

function Value({ item }: { item: DeviceStatusItem }) {
  const v = item.value
  switch (item.kind) {
    case 'bool':
      return v ? <span className="font-medium text-emerald-700">Sí</span> : <span className="text-slate-500">No</span>
    case 'datetime':
      return (
        <span>
          {fmtDateTime(String(v))} <span className="text-slate-400">· {timeAgo(String(v))}</span>
        </span>
      )
    case 'date':
      return <span>{new Date(`${v}T12:00:00`).toLocaleDateString('es-CL')}</span>
    case 'mono':
      return <span className="font-mono">{String(v)}</span>
    default:
      return <span>{String(v)}</span>
  }
}

/**
 * Ficha del equipo consultada en vivo al proveedor (en 18GPS: loadUser + GetAdvancedFunctionInfo).
 * No se refresca sola para no gastar el límite de llamadas: se pide al abrir y con "Actualizar".
 */
export default function StatusCard({ deviceId, onRefresh }: { deviceId: string; onRefresh?: () => void }) {
  const status = useAsync(() => api.getDeviceStatus(deviceId), [deviceId])
  const r = status.data

  return (
    <div className="card p-4">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="font-medium text-slate-800">Estado del equipo</div>
          <div className="text-xs text-slate-500">
            {r ? `${r.source} · consultado ${fmtDateTime(r.fetchedAt)}` : 'Consultando al proveedor…'}
          </div>
        </div>
        <button
          className="btn-secondary"
          disabled={status.loading}
          onClick={() => {
            status.reload()
            onRefresh?.()
          }}
        >
          <RefreshCw size={15} className={status.loading ? 'animate-spin' : ''} />
          {status.loading ? 'Consultando…' : 'Actualizar'}
        </button>
      </div>
      {status.error && <ErrorBox error={status.error} />}
      {r?.warnings?.map((w) => (
        <div key={w} className="mb-3 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800">
          {w}
        </div>
      ))}
      {r && (
        <div className={`grid gap-4 sm:grid-cols-2 xl:grid-cols-4 ${status.loading ? 'opacity-60' : ''}`}>
          {r.sections.map((s) => (
            <div key={s.title}>
              <div className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-slate-500">{s.title}</div>
              <dl className="space-y-1.5 text-sm">
                {s.items.map((it) => (
                  <div key={it.key} title={it.hint}>
                    <dt className="text-xs text-slate-500">{it.label}</dt>
                    <dd className="break-words text-slate-800">
                      <Value item={it} />
                    </dd>
                  </div>
                ))}
              </dl>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
