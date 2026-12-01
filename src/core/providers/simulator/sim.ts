/**
 * Simulador determinístico de telemetría.
 *
 * La posición de cada equipo es una función pura del tiempo y de su externalId: no hay
 * estado guardado, el mapa "se mueve" solo y el historial es consistente con la posición
 * en vivo. Así el demo funciona sin backend y sin base de datos.
 */
import type { AlarmEvent, AlarmType, Connectivity, DeviceSnapshot, Position, TimeRange } from '../../domain'
import { bearing, haversine } from '../../geo'
import { REGION_TZ_OFFSET_SEC, ROUTES, type SimRegion, type SimRoute } from './routes'

const DRIVE_PER_HOUR = 25 * 60 // 25 min en movimiento por hora activa
const STEP_SEC = 30

export function hash(str: string): number {
  let h = 2166136261
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return h >>> 0
}

/** Pseudo-aleatorio en [0,1) determinístico a partir de semilla + índice */
export function rand(seed: number, i: number): number {
  let t = (seed + Math.imul(i, 0x9e3779b9)) >>> 0
  t = Math.imul(t ^ (t >>> 15), t | 1)
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296
}

export interface SimProfile {
  seed: number
  route: SimRoute
  tzOffsetSec: number
  cumulative: number[]
  loopLength: number
  phaseSec: number
  activeStart: number
  activeEnd: number
  /** Escenario forzado para el demo */
  scenario: 'normal' | 'offline' | 'sleep' | 'off'
  /** Horas atrás en que dejó de reportar (para escenarios no normales) */
  silentForHours: number
  baseTotalKm: number
}

/** Escenarios fijos para algunos IMEI del seed, para que el demo muestre todos los estados. */
const SCENARIOS: Record<string, { scenario: SimProfile['scenario']; silentForHours: number }> = {
  '860000000000106': { scenario: 'offline', silentForHours: 5 },
  '860000000000206': { scenario: 'sleep', silentForHours: 30 },
  '359710000000301': { scenario: 'off', silentForHours: 72 },
}

const profiles = new Map<string, SimProfile>()
const regions = new Map<string, { region: SimRegion; routeHint?: string }>()

/**
 * Indica en qué ciudad simular un equipo (según la zona horaria del dispositivo) y,
 * opcionalmente, un tipo de ruta preferido ('highway' para camiones troncales).
 */
export function setSimRegion(externalId: string, region: SimRegion, routeHint?: string) {
  const prev = regions.get(externalId)
  if (prev?.region === region && prev.routeHint === routeHint) return
  regions.set(externalId, { region, routeHint })
  profiles.delete(externalId)
}

export function profileFor(externalId: string): SimProfile {
  let p = profiles.get(externalId)
  if (p) return p
  const seed = hash(externalId)
  const { region, routeHint } = regions.get(externalId) ?? { region: 'cl' as SimRegion }
  const pool = ROUTES[region]
  // La última ruta de cada región es carretera: se reserva para camiones troncales
  const route = routeHint === 'highway' ? pool[pool.length - 1] : pool[seed % (pool.length - 1)]
  const cumulative = [0]
  const pts = route.points
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i]
    const b = pts[(i + 1) % pts.length]
    cumulative.push(cumulative[i] + haversine(a[0], a[1], b[0], b[1]))
  }
  const sc = SCENARIOS[externalId] ?? { scenario: 'normal' as const, silentForHours: 0 }
  p = {
    seed,
    route,
    tzOffsetSec: REGION_TZ_OFFSET_SEC[region],
    cumulative,
    loopLength: cumulative[cumulative.length - 1],
    phaseSec: Math.floor(rand(seed, 1) * 3600),
    activeStart: 6 + Math.floor(rand(seed, 2) * 3),
    activeEnd: 19 + Math.floor(rand(seed, 3) * 4),
    scenario: sc.scenario,
    silentForHours: sc.silentForHours,
    baseTotalKm: 8000 + Math.floor(rand(seed, 4) * 90000),
  }
  profiles.set(externalId, p)
  return p
}

/** Segundos acumulados en movimiento desde la época hasta t (ms) */
function drivingSeconds(p: SimProfile, tMs: number): number {
  const local = Math.floor(tMs / 1000) + p.tzOffsetSec + p.phaseSec
  const day = Math.floor(local / 86400)
  const sod = local - day * 86400
  const activeHours = p.activeEnd - p.activeStart
  let d = day * activeHours * DRIVE_PER_HOUR
  const hour = Math.floor(sod / 3600)
  const sec = sod - hour * 3600
  for (let h = p.activeStart; h < p.activeEnd; h++) {
    if (h < hour) d += DRIVE_PER_HOUR
    else if (h === hour) d += Math.min(sec, DRIVE_PER_HOUR)
  }
  return d
}

function isMoving(p: SimProfile, tMs: number): boolean {
  return drivingSeconds(p, tMs) !== drivingSeconds(p, tMs - 1000)
}

/** Instante "actual" del equipo: los equipos sin conexión quedan congelados en el pasado */
export function deviceNow(p: SimProfile, nowMs = Date.now()): number {
  if (p.scenario === 'normal') return nowMs
  const hourFloor = Math.floor(nowMs / 3600_000) * 3600_000
  return hourFloor - p.silentForHours * 3600_000 - Math.floor(rand(p.seed, 9) * 1800_000)
}

export function positionAt(p: SimProfile, tMs: number): Position {
  const moving = isMoving(p, tMs)
  const meters = (drivingSeconds(p, tMs) * p.route.speedKmh) / 3.6
  const dist = meters % p.loopLength
  const pts = p.route.points
  let i = 0
  while (i < pts.length - 1 && p.cumulative[i + 1] < dist) i++
  const a = pts[i]
  const b = pts[(i + 1) % pts.length]
  const segLen = p.cumulative[i + 1] - p.cumulative[i] || 1
  const f = (dist - p.cumulative[i]) / segLen
  const tick = Math.floor(tMs / 1000 / STEP_SEC)
  const jitter = moving ? 0.00004 : 0.00001
  const lat = a[0] + (b[0] - a[0]) * f + (rand(p.seed, tick) - 0.5) * jitter
  const lng = a[1] + (b[1] - a[1]) * f + (rand(p.seed, tick + 7) - 0.5) * jitter
  const speed = moving ? Math.max(5, p.route.speedKmh * (0.65 + rand(p.seed, tick + 3) * 0.75)) : 0
  const hourLocal = new Date(tMs + p.tzOffsetSec * 1000).getUTCHours()
  const acc = moving || (hourLocal >= p.activeStart && hourLocal < p.activeEnd && rand(p.seed, Math.floor(tMs / 600_000)) > 0.6)
  return {
    ts: new Date(tMs).toISOString(),
    lat,
    lng,
    speedKmh: Math.round(speed * 10) / 10,
    heading: Math.round(bearing(a[0], a[1], b[0], b[1])),
    altitude: Math.round(520 + rand(p.seed, tick + 5) * 60),
    source: rand(p.seed, tick + 11) > 0.97 ? 'lbs' : 'gps',
    acc,
    batteryPct: 100,
    voltage: Math.round((acc ? 13.6 + rand(p.seed, tick) * 0.6 : 12.3 + rand(p.seed, tick) * 0.3) * 10) / 10,
    signal: 14 + Math.floor(rand(p.seed, tick + 13) * 17),
  }
}

export function snapshot(deviceId: string, externalId: string, nowMs = Date.now()): DeviceSnapshot {
  const p = profileFor(externalId)
  const t = Math.floor(deviceNow(p, nowMs) / 1000 / 10) * 10_000 // reporta cada 10 s
  const pos = positionAt(p, t)
  if (p.scenario !== 'normal') {
    pos.speedKmh = 0
    pos.acc = false
  }
  const dayStart = startOfLocalDay(nowMs, p.tzOffsetSec)
  const todayM = Math.max(0, ((drivingSeconds(p, t) - drivingSeconds(p, Math.min(dayStart, t))) * p.route.speedKmh) / 3.6)
  const connectivity: Connectivity = p.scenario === 'normal' ? 'online' : p.scenario
  return {
    deviceId,
    connectivity,
    moving: p.scenario === 'normal' && isMoving(p, t),
    lastPosition: pos,
    lastCommunication: new Date(t).toISOString(),
    batteryPct: p.scenario === 'sleep' ? 18 : p.scenario === 'off' ? 0 : 100,
    externalVoltage: p.scenario === 'off' ? 0 : pos.voltage,
    acc: pos.acc,
    charging: pos.acc,
    signal: pos.signal,
    todayMileageM: Math.round(todayM),
    totalMileageM: Math.round(p.baseTotalKm * 1000 + (drivingSeconds(p, t) * p.route.speedKmh) / 3.6 / 50),
    extra: { ruta: p.route.name, iccid: `89${p.tzOffsetSec === -6 * 3600 ? '52' : '56'}${String(p.seed).padStart(14, '0').slice(0, 14)}` },
  }
}

export function startOfLocalDay(nowMs: number, tzOffsetSec: number): number {
  const local = nowMs + tzOffsetSec * 1000
  return local - (local % 86400_000) - tzOffsetSec * 1000
}

export function track(externalId: string, range: TimeRange, nowMs = Date.now()): Position[] {
  const p = profileFor(externalId)
  const from = Math.ceil(new Date(range.from).getTime() / 1000 / STEP_SEC) * STEP_SEC * 1000
  const to = Math.min(new Date(range.to).getTime(), deviceNow(p, nowMs))
  const out: Position[] = []
  let wasMoving = false
  for (let t = from; t <= to; t += STEP_SEC * 1000) {
    const moving = isMoving(p, t)
    // Mientras está detenido solo guardamos un punto cada 10 min (como un equipo real en reposo)
    if (moving || wasMoving || (t / 1000) % 600 === 0) out.push(positionAt(p, t))
    wasMoving = moving
  }
  return out
}

export function mileage(externalId: string, range: TimeRange): number {
  const p = profileFor(externalId)
  const a = drivingSeconds(p, new Date(range.from).getTime())
  const b = drivingSeconds(p, Math.min(new Date(range.to).getTime(), deviceNow(p)))
  return Math.max(0, ((b - a) * p.route.speedKmh) / 3.6)
}

const ALARM_POOL: AlarmType[] = ['overspeed', 'overspeed', 'overspeed', 'vibration', 'power_cut', 'geofence_exit', 'geofence_enter', 'low_battery', 'sos', 'light']

export function alarms(deviceId: string, externalId: string, range: TimeRange, speedLimit = 90): AlarmEvent[] {
  const p = profileFor(externalId)
  const from = new Date(range.from).getTime()
  const to = Math.min(new Date(range.to).getTime(), deviceNow(p))
  const out: AlarmEvent[] = []
  const firstDay = Math.floor(from / 86400_000)
  const lastDay = Math.floor(to / 86400_000)
  for (let day = firstDay; day <= lastDay; day++) {
    const n = Math.floor(rand(p.seed, day * 31) * 4)
    for (let k = 0; k < n; k++) {
      const t = day * 86400_000 + Math.floor(rand(p.seed, day * 31 + k + 1) * 86400_000)
      if (t < from || t > to) continue
      const type = ALARM_POOL[Math.floor(rand(p.seed, day * 97 + k) * ALARM_POOL.length)]
      const pos = positionAt(p, t)
      const speed = type === 'overspeed' ? Math.max(speedLimit + 4, pos.speedKmh + 25) : pos.speedKmh
      out.push({ id: `sim:${externalId}:${t}`, deviceId, type, ts: new Date(t).toISOString(), lat: pos.lat, lng: pos.lng, speedKmh: Math.round(speed) })
    }
  }
  return out.sort((a, b) => b.ts.localeCompare(a.ts))
}
