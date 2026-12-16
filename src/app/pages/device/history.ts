import type { Position } from '@/core/domain'
import { haversine } from '@/core/geo'

export interface Stop {
  from: string
  to: string
  lat: number
  lng: number
  durationMs: number
}

export interface TrackSummary {
  distanceM: number
  maxSpeed: number
  avgMovingSpeed: number
  movingMs: number
  stops: Stop[]
}

/** Calcula paradas y métricas del recorrido. En producción esto se pre-calcula en el pipeline. */
export function summarize(points: Position[], stopThresholdMin: number): TrackSummary {
  let distanceM = 0
  let maxSpeed = 0
  let movingMs = 0
  let speedSum = 0
  let speedN = 0
  const stops: Stop[] = []
  let runStart: Position | null = null

  for (let i = 0; i < points.length; i++) {
    const p = points[i]
    const prev = points[i - 1]
    if (prev) {
      const dt = new Date(p.ts).getTime() - new Date(prev.ts).getTime()
      const d = haversine(prev.lat, prev.lng, p.lat, p.lng)
      // Distancia: también entre puntos espaciados (equipos que reportan cada mucho tiempo),
      // si hubo desplazamiento real y no es un salto imposible (> 200 km/h promedio)
      const moved = prev.speedKmh > 2 || p.speedKmh > 2 || d > 200
      if (moved && dt > 0 && d / (dt / 3600_000) < 200_000) distanceM += d
      if (prev.speedKmh > 2 && dt < 5 * 60_000) movingMs += dt
    }
    if (p.speedKmh > 2) {
      maxSpeed = Math.max(maxSpeed, p.speedKmh)
      speedSum += p.speedKmh
      speedN++
      if (runStart) {
        const dur = new Date(p.ts).getTime() - new Date(runStart.ts).getTime()
        if (dur >= stopThresholdMin * 60_000) stops.push({ from: runStart.ts, to: p.ts, lat: runStart.lat, lng: runStart.lng, durationMs: dur })
        runStart = null
      }
    } else if (!runStart) {
      runStart = p
    }
  }
  if (runStart && points.length) {
    const last = points[points.length - 1]
    const dur = new Date(last.ts).getTime() - new Date(runStart.ts).getTime()
    if (dur >= stopThresholdMin * 60_000) stops.push({ from: runStart.ts, to: last.ts, lat: runStart.lat, lng: runStart.lng, durationMs: dur })
  }
  return { distanceM, maxSpeed, avgMovingSpeed: speedN ? speedSum / speedN : 0, movingMs, stops }
}

/** Divide la polilínea en tramos continuos (corta cuando hay huecos > 15 min). */
export function segments(points: Position[]): [number, number][][] {
  const out: [number, number][][] = []
  let cur: [number, number][] = []
  for (let i = 0; i < points.length; i++) {
    const p = points[i]
    const prev = points[i - 1]
    if (prev && new Date(p.ts).getTime() - new Date(prev.ts).getTime() > 15 * 60_000 && cur.length) {
      out.push(cur)
      cur = []
    }
    cur.push([p.lat, p.lng])
  }
  if (cur.length) out.push(cur)
  return out
}
