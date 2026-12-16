import L from 'leaflet'
import { Pause, Play, Search } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { CircleMarker, Marker, Polyline, Tooltip } from 'react-leaflet'
import { api } from '@/api'
import type { Device, Position } from '@/core/domain'
import { BaseMap, FitBounds, vehicleIcon } from '../../components/map'
import { ErrorBox, Loading, Stat } from '../../components/ui'
import { fmtDateTime, fmtDuration, fmtKm, fmtTime, toLocalInput } from '../../lib/format'
import { segments, summarize } from './history'

type Preset = 'today' | 'yesterday' | '24h' | '3d' | 'custom'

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

export default function HistoryTab({ device }: { device: Device }) {
  const [preset, setPreset] = useState<Preset>('today')
  const [from, setFrom] = useState(() => toLocalInput(presetRange('today')[0]))
  const [to, setTo] = useState(() => toLocalInput(presetRange('today')[1]))
  const [points, setPoints] = useState<Position[] | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string>()
  const [idx, setIdx] = useState(0)
  const [playing, setPlaying] = useState(false)

  async function load(f = from, t = to) {
    setLoading(true)
    setError(undefined)
    setPlaying(false)
    try {
      const pts = await api.getTrack(device.id, { from: new Date(f).toISOString(), to: new Date(t).toISOString() })
      setPoints(pts)
      setIdx(0)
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

  const summary = useMemo(() => (points ? summarize(points, device.settings.stopThresholdMin) : null), [points, device.settings.stopThresholdMin])
  const segs = useMemo(() => (points ? segments(points) : []), [points])
  const cur = points?.[idx]
  const overspeed = useMemo(() => points?.filter((p) => p.speedKmh > device.settings.speedLimitKmh) ?? [], [points, device.settings.speedLimitKmh])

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
          <Stat label="Paradas" value={summary.stops.length} />
          <Stat label={`Sobre ${device.settings.speedLimitKmh} km/h`} value={`${overspeed.length} pts`} />
        </div>
      )}

      <div className="grid gap-4 lg:grid-cols-3">
        <div className="card overflow-hidden lg:col-span-2">
          <div className="relative h-[480px]">
            {loading && <div className="absolute inset-0 z-[1000] flex items-center justify-center bg-white/60"><Loading label="Cargando recorrido…" /></div>}
            <BaseMap>
              {points && points.length > 0 && <FitBounds points={points.map((p) => [p.lat, p.lng])} once={false} />}
              {/* Recorrido completo punteado: une también los tramos separados por huecos > 15 min */}
              {points && points.length > 1 && (
                <Polyline positions={points.map((p): [number, number] => [p.lat, p.lng])} pathOptions={{ color: '#0d9488', weight: 2, opacity: 0.6, dashArray: '4 6' }} />
              )}
              {segs.map((s, i) => (
                <Polyline key={i} positions={s} pathOptions={{ color: '#0d9488', weight: 4, opacity: 0.85 }} />
              ))}
              {/* Cada posición reportada, para que se vean aunque el equipo reporte cada mucho tiempo */}
              {points?.map((p, i) => (
                <CircleMarker key={`p${p.ts}`} center={[p.lat, p.lng]} radius={3.5} pathOptions={{ color: '#0f766e', weight: 1.5, fillColor: '#fff', fillOpacity: 1 }} eventHandlers={{ click: () => setIdx(i) }}>
                  <Tooltip>
                    {fmtDateTime(p.ts)} · {Math.round(p.speedKmh)} km/h · {p.source.toUpperCase()}
                  </Tooltip>
                </CircleMarker>
              ))}
              {overspeed.map((p) => (
                <CircleMarker key={p.ts} center={[p.lat, p.lng]} radius={3} pathOptions={{ color: '#dc2626', fillOpacity: 1 }}>
                  <Tooltip>
                    {p.speedKmh} km/h · {fmtTime(p.ts)}
                  </Tooltip>
                </CircleMarker>
              ))}
              {summary?.stops.map((s) => (
                <CircleMarker key={s.from} center={[s.lat, s.lng]} radius={7} pathOptions={{ color: '#fff', weight: 2, fillColor: '#f59e0b', fillOpacity: 1 }}>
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
              <button className="btn-secondary px-2.5" onClick={() => (idx >= points.length - 1 && setIdx(0), setPlaying(!playing))} aria-label={playing ? 'Pausar' : 'Reproducir'}>
                {playing ? <Pause size={16} /> : <Play size={16} />}
              </button>
              <input type="range" min={0} max={points.length - 1} value={idx} onChange={(e) => setIdx(Number(e.target.value))} className="flex-1 accent-teal-600" />
              <div className="w-44 text-right text-xs text-slate-600">
                {fmtDateTime(cur?.ts)}
                <br />
                {cur?.speedKmh} km/h
              </div>
            </div>
          )}
          {points && points.length === 0 && <div className="border-t border-slate-200 p-4 text-sm text-slate-500">Sin posiciones en el rango seleccionado.</div>}
        </div>

        <div className="card max-h-[560px] overflow-y-auto">
          <div className="sticky top-0 border-b border-slate-200 bg-white px-4 py-3 text-sm font-medium">Paradas (≥ {device.settings.stopThresholdMin} min)</div>
          <ul className="divide-y divide-slate-100 text-sm">
            {summary?.stops.map((s, i) => (
              <li key={s.from}>
                <button
                  className="w-full px-4 py-2.5 text-left hover:bg-slate-50"
                  onClick={() => {
                    const j = points!.findIndex((p) => p.ts === s.from)
                    if (j >= 0) setIdx(j)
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
            {summary && !summary.stops.length && <li className="px-4 py-3 text-slate-500">Sin paradas.</li>}
          </ul>
        </div>
      </div>
    </div>
  )
}
