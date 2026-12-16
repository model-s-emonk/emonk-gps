import L from 'leaflet'
import { Download, Pause, Play, Search } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { CircleMarker, Marker, Polyline, Tooltip, useMap } from 'react-leaflet'
import { api } from '@/api'
import type { Device, Position } from '@/core/domain'
import { BaseMap, FitBounds, vehicleIcon } from '../../components/map'
import { ErrorBox, Loading, Stat } from '../../components/ui'
import { fmtDateTime, fmtDuration, fmtKm, fmtTime, toLocalInput } from '../../lib/format'
import { segments, summarize } from './history'

type Preset = 'today' | 'yesterday' | '24h' | '3d' | '7d' | '30d' | 'custom'

function presetRange(p: Preset): [Date, Date] {
  const now = new Date()
  const sod = new Date(now)
  sod.setHours(0, 0, 0, 0)
  switch (p) {
    case 'yesterday':
      return [new Date(sod.getTime() - 86400_000), new Date(sod.getTime() - 1000)]
    case '24h':
      return [new Date(now.getTime() - 86400_000), now]
    case '3d':
      return [new Date(now.getTime() - 3 * 86400_000), now]
    case '7d':
      return [new Date(now.getTime() - 7 * 86400_000), now]
    case '30d':
      return [new Date(now.getTime() - 30 * 86400_000), now]
    default:
      return [sod, now]
  }
}

const pinIcon = (color: string, letter: string) =>
  L.divIcon({
    className: 'vehicle-marker',
    iconSize: [24, 24],
    iconAnchor: [12, 12],
    html: `<div style="background:${color};color:white;width:24px;height:24px;border-radius:999px;display:flex;align-items:center;justify-content:center;font-size:11px;font-weight:700;border:2px solid white;box-shadow:0 1px 3px rgba(0,0,0,.3)">${letter}</div>`,
  })

const SOURCE_LABEL: Record<string, string> = { gps: 'GPS', wifi: 'WiFi', lbs: 'Antenas', unknown: '—' }
const PAGE = 500

/** Centra el mapa en la posición elegida en la lista */
function FlyTo({ point }: { point?: Position }) {
  const map = useMap()
  useEffect(() => {
    if (point) map.panTo([point.lat, point.lng], { animate: true })
  }, [point, map])
  return null
}

function downloadCsv(device: Device, points: Position[]) {
  const head = ['n', 'fecha_hora_local', 'ts_utc', 'lat', 'lng', 'velocidad_kmh', 'rumbo', 'fuente', 'acc', 'voltaje', 'bateria_pct', 'senal']
  const rows = points.map((p, i) =>
    [i + 1, fmtDateTime(p.ts), p.ts, p.lat, p.lng, p.speedKmh, p.heading, p.source, p.acc ?? '', p.voltage ?? '', p.batteryPct ?? '', p.signal ?? ''].join(','),
  )
  const blob = new Blob([[head.join(','), ...rows].join('\n')], { type: 'text/csv;charset=utf-8' })
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = `historial-${device.tagName.replace(/\W+/g, '_')}.csv`
  a.click()
  URL.revokeObjectURL(a.href)
}

export default function HistoryTab({ device }: { device: Device }) {
  const [preset, setPreset] = useState<Preset>('today')
  const [from, setFrom] = useState(() => toLocalInput(presetRange('today')[0]))
  const [to, setTo] = useState(() => toLocalInput(presetRange('today')[1]))
  const [points, setPoints] = useState<Position[] | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string>()
  const [idx, setIdx] = useState(0)
  const [playing, setPlaying] = useState(false)
  const [panel, setPanel] = useState<'points' | 'stops'>('points')
  const [showStops, setShowStops] = useState(false)
  const [stopMin, setStopMin] = useState(5)
  const [visible, setVisible] = useState(PAGE)
  const [follow, setFollow] = useState(false)
  const listRef = useRef<HTMLDivElement>(null)

  async function load(f = from, t = to) {
    setLoading(true)
    setError(undefined)
    setPlaying(false)
    try {
      const pts = await api.getTrack(device.id, { from: new Date(f).toISOString(), to: new Date(t).toISOString() })
      setPoints(pts)
      setIdx(0)
      setVisible(PAGE)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [device.id])

  useEffect(() => {
    if (!playing || !points) return
    const t = setInterval(() => {
      setIdx((i) => {
        if (i >= points.length - 1) {
          setPlaying(false)
          return i
        }
        return i + 1
      })
    }, 60)
    return () => clearInterval(t)
  }, [playing, points])

  // Mantener visible en la lista la fila seleccionada
  useEffect(() => {
    if (panel !== 'points') return
    if (idx >= visible) setVisible(Math.ceil((idx + 1) / PAGE) * PAGE)
    listRef.current?.querySelector(`[data-i="${idx}"]`)?.scrollIntoView({ block: 'nearest' })
  }, [idx, panel, visible])

  const summary = useMemo(() => (points ? summarize(points, stopMin) : null), [points, stopMin])
  const segs = useMemo(() => (points ? segments(points) : []), [points])
  const cur = points?.[idx]
  const overspeed = useMemo(() => points?.filter((p) => p.speedKmh > device.settings.speedLimitKmh) ?? [], [points, device.settings.speedLimitKmh])
  const select = (i: number) => (setPlaying(false), setFollow(true), setIdx(i))

  return (
    <div className="space-y-4">
      <div className="card flex flex-wrap items-end gap-3 p-4">
        <div className="flex flex-wrap gap-1.5">
          {(
            [
              ['today', 'Hoy'],
              ['yesterday', 'Ayer'],
              ['24h', 'Últimas 24 h'],
              ['3d', 'Últimos 3 días'],
              ['7d', '7 días'],
              ['30d', '30 días'],
            ] as [Preset, string][]
          ).map(([k, label]) => (
            <button
              key={k}
              className={`rounded-full border px-3 py-1.5 text-xs ${preset === k ? 'border-slate-800 bg-slate-800 text-white' : 'border-slate-200 hover:bg-slate-50'}`}
              onClick={() => {
                const [f, t] = presetRange(k)
                setPreset(k)
                setFrom(toLocalInput(f))
                setTo(toLocalInput(t))
                load(toLocalInput(f), toLocalInput(t))
              }}
            >
              {label}
            </button>
          ))}
        </div>
        <label className="text-xs">
          <span className="field-label">Desde</span>
          <input type="datetime-local" className="input" value={from} onChange={(e) => (setFrom(e.target.value), setPreset('custom'))} />
        </label>
        <label className="text-xs">
          <span className="field-label">Hasta</span>
          <input type="datetime-local" className="input" value={to} onChange={(e) => (setTo(e.target.value), setPreset('custom'))} />
        </label>
        <button className="btn-primary" onClick={() => load()} disabled={loading}>
          <Search size={15} /> Consultar
        </button>
      </div>
      <ErrorBox error={error} />

      {summary && (
        <div className="grid grid-cols-2 gap-3 md:grid-cols-6">
          <Stat label="Posiciones" value={points!.length} />
          <Stat label="Distancia" value={fmtKm(summary.distanceM)} />
          <Stat label="Tiempo en movimiento" value={fmtDuration(summary.movingMs)} />
          <Stat label="Vel. máxima" value={`${Math.round(summary.maxSpeed)} km/h`} />
          <Stat label={`Paradas ≥ ${stopMin} min`} value={summary.stops.length} />
          <Stat label={`Sobre ${device.settings.speedLimitKmh} km/h`} value={`${overspeed.length} pts`} />
        </div>
      )}

      <div className="grid gap-4 lg:grid-cols-3">
        <div className="card overflow-hidden lg:col-span-2">
          <div className="relative h-[520px]">
            {loading && <div className="absolute inset-0 z-[1000] flex items-center justify-center bg-white/60"><Loading label="Cargando recorrido…" /></div>}
            <BaseMap>
              {points && points.length > 0 && <FitBounds points={points.map((p) => [p.lat, p.lng])} once={false} />}
              {follow && <FlyTo point={cur} />}
              {/* Recorrido completo punteado: une también los tramos separados por huecos > 15 min */}
              {points && points.length > 1 && (
                <Polyline positions={points.map((p): [number, number] => [p.lat, p.lng])} pathOptions={{ color: '#0d9488', weight: 2, opacity: 0.6, dashArray: '4 6' }} />
              )}
              {segs.map((s, i) => (
                <Polyline key={i} positions={s} pathOptions={{ color: '#0d9488', weight: 4, opacity: 0.85 }} />
              ))}
              {/* Todas las posiciones registradas */}
              {points?.map((p, i) => (
                <CircleMarker
                  key={`p${i}`}
                  center={[p.lat, p.lng]}
                  radius={3.5}
                  pathOptions={{ color: p.speedKmh > device.settings.speedLimitKmh ? '#dc2626' : '#0f766e', weight: 1.5, fillColor: '#fff', fillOpacity: 1 }}
                  eventHandlers={{ click: () => (setPanel('points'), select(i)) }}
                >
                  <Tooltip>
                    #{i + 1} · {fmtDateTime(p.ts)} · {Math.round(p.speedKmh)} km/h · {SOURCE_LABEL[p.source] ?? p.source}
                  </Tooltip>
                </CircleMarker>
              ))}
              {showStops &&
                summary?.stops.map((s) => (
                  <CircleMarker key={s.from} center={[s.lat, s.lng]} radius={8} pathOptions={{ color: '#fff', weight: 2, fillColor: '#f59e0b', fillOpacity: 1 }}>
                    <Tooltip>
                      Parada {fmtDuration(s.durationMs)} · {fmtTime(s.from)}–{fmtTime(s.to)}
                    </Tooltip>
                  </CircleMarker>
                ))}
              {points && points.length > 0 && (
                <>
                  <Marker position={[points[0].lat, points[0].lng]} icon={pinIcon('#16a34a', 'A')} />
                  <Marker position={[points[points.length - 1].lat, points[points.length - 1].lng]} icon={pinIcon('#dc2626', 'B')} />
                </>
              )}
              {cur && <Marker position={[cur.lat, cur.lng]} icon={vehicleIcon(cur.speedKmh > 2 ? 'moving' : 'idle', cur.heading, device.tagName)} zIndexOffset={1000} />}
            </BaseMap>
          </div>
          {points && points.length > 0 && (
            <div className="flex items-center gap-3 border-t border-slate-200 px-4 py-3">
              <button className="btn-secondary px-2.5" onClick={() => (setFollow(false), idx >= points.length - 1 && setIdx(0), setPlaying(!playing))} aria-label={playing ? 'Pausar' : 'Reproducir'}>
                {playing ? <Pause size={16} /> : <Play size={16} />}
              </button>
              <input type="range" min={0} max={points.length - 1} value={idx} onChange={(e) => (setFollow(false), setIdx(Number(e.target.value)))} className="flex-1 accent-teal-600" />
              <div className="w-48 text-right text-xs text-slate-600">
                #{idx + 1} de {points.length} · {fmtDateTime(cur?.ts)}
                <br />
                {cur?.speedKmh} km/h
              </div>
            </div>
          )}
          {points && points.length === 0 && <div className="border-t border-slate-200 p-4 text-sm text-slate-500">Sin posiciones en el rango seleccionado.</div>}
        </div>

        <div className="card flex max-h-[600px] flex-col">
          <div className="flex items-center gap-1 border-b border-slate-200 px-2 pt-2">
            {(
              [
                ['points', `Posiciones (${points?.length ?? 0})`],
                ['stops', `Paradas (${summary?.stops.length ?? 0})`],
              ] as const
            ).map(([k, label]) => (
              <button
                key={k}
                onClick={() => setPanel(k)}
                className={`-mb-px border-b-2 px-3 py-2 text-sm ${panel === k ? 'border-brand-600 font-medium text-slate-900' : 'border-transparent text-slate-500 hover:text-slate-700'}`}
              >
                {label}
              </button>
            ))}
            {!!points?.length && (
              <button className="ml-auto mb-1 flex items-center gap-1 rounded-md px-2 py-1 text-xs text-slate-600 hover:bg-slate-100" onClick={() => downloadCsv(device, points)} title="Descargar todas las posiciones en CSV">
                <Download size={14} /> CSV
              </button>
            )}
          </div>

          {panel === 'points' ? (
            <div ref={listRef} className="flex-1 overflow-y-auto">
              <table className="w-full text-xs">
                <thead className="sticky top-0 bg-white text-left text-slate-500 shadow-[0_1px_0_#e2e8f0]">
                  <tr>
                    <th className="px-3 py-2 font-medium">#</th>
                    <th className="px-2 py-2 font-medium">Fecha y hora</th>
                    <th className="px-2 py-2 text-right font-medium">km/h</th>
                    <th className="px-2 py-2 font-medium">Fuente</th>
                    <th className="px-2 py-2 font-medium">ACC</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {points?.slice(0, visible).map((p, i) => (
                    <tr key={i} data-i={i} onClick={() => select(i)} className={`cursor-pointer ${i === idx ? 'bg-brand-50' : 'hover:bg-slate-50'}`} title={`${p.lat.toFixed(6)}, ${p.lng.toFixed(6)}`}>
                      <td className="px-3 py-1.5 text-slate-400">{i + 1}</td>
                      <td className="whitespace-nowrap px-2 py-1.5">{fmtDateTime(p.ts)}</td>
                      <td className={`px-2 py-1.5 text-right tabular-nums ${p.speedKmh > device.settings.speedLimitKmh ? 'font-medium text-red-600' : ''}`}>{Math.round(p.speedKmh)}</td>
                      <td className="px-2 py-1.5 text-slate-600">{SOURCE_LABEL[p.source] ?? p.source}</td>
                      <td className="px-2 py-1.5 text-slate-600">{p.acc === undefined ? '—' : p.acc ? 'On' : 'Off'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {points && points.length > visible && (
                <button className="w-full border-t border-slate-200 py-2.5 text-xs text-brand-700 hover:bg-slate-50" onClick={() => setVisible((v) => v + PAGE)}>
                  Mostrar {Math.min(PAGE, points.length - visible)} más ({points.length - visible} restantes)
                </button>
              )}
              {points && !points.length && <div className="px-4 py-3 text-sm text-slate-500">Sin posiciones.</div>}
            </div>
          ) : (
            <div className="flex-1 overflow-y-auto">
              <div className="flex flex-wrap items-center gap-3 border-b border-slate-100 px-4 py-2.5 text-xs">
                <label className="flex items-center gap-1.5">
                  Detenido al menos
                  <input type="number" min={1} max={600} value={stopMin} onChange={(e) => setStopMin(Math.max(1, Number(e.target.value) || 1))} className="input w-16 py-1 text-xs" />
                  min
                </label>
                <label className="flex items-center gap-1.5">
                  <input type="checkbox" checked={showStops} onChange={(e) => setShowStops(e.target.checked)} className="accent-amber-500" />
                  Ver en el mapa
                </label>
              </div>
              <ul className="divide-y divide-slate-100 text-sm">
                {summary?.stops.map((s, i) => (
                  <li key={s.from}>
                    <button
                      className="w-full px-4 py-2.5 text-left hover:bg-slate-50"
                      onClick={() => {
                        setShowStops(true)
                        const j = points!.findIndex((p) => p.ts === s.from)
                        if (j >= 0) select(j)
                      }}
                    >
                      <div className="flex justify-between">
                        <span className="font-medium">Parada {i + 1}</span>
                        <span className="text-slate-500">{fmtDuration(s.durationMs)}</span>
                      </div>
                      <div className="text-xs text-slate-500">
                        {fmtDateTime(s.from)} → {fmtTime(s.to)}
                      </div>
                    </button>
                  </li>
                ))}
                {summary && !summary.stops.length && <li className="px-4 py-3 text-slate-500">Sin paradas de {stopMin} min o más.</li>}
              </ul>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
