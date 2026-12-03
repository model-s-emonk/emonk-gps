/**
 * Adaptador para la API abierta de 芯跃 (Corefly) v1.0.8.
 *
 * Cubre: firma HMAC-SHA256, conversión de fechas (UTC+8), conversión de coordenadas
 * BD09 -> WGS84, mapeo de enums a modelo canónico, partición de rangos según los
 * límites del proveedor (31 días trayectos / 7 días kilometraje) y reintentos ante
 * 429 OPEN_API_QPS_EXCEEDED respetando Retry-After.
 *
 * Usa solo `fetch` y WebCrypto, por lo que corre igual en Lambda (Node 18+) y en el navegador.
 * IMPORTANTE: en producción esto se ejecuta SOLO en el backend; el AppSecret nunca llega al cliente.
 */
import type { AlarmEvent, AlarmType, Connectivity, DeviceSnapshot, LocationSource, Page, Position, TimeRange } from '../../domain'
import { bd09ToWgs84 } from '../../geo'
import type { CommandRequest, GpsProviderAdapter } from '../types'
import { COREFLY_INFO } from './info'

export interface CoreflyConfig {
  baseUrl: string // p.ej. https://api.example.com
  appKey: string
  appSecret: string
  /** Si el proveedor entrega coordenadas en BD09 también fuera de China. Validar con un equipo real. */
  coordinatesAreBd09?: boolean
  fetchImpl?: typeof fetch
  maxRetries?: number
}

interface CoreflyEnvelope<T> {
  code: number
  msg: string
  data?: T
  total?: number
  rows?: T
  errorCode?: string
}

export class CoreflyApiError extends Error {
  constructor(
    message: string,
    readonly httpStatus: number,
    readonly errorCode?: string,
    readonly retryAfterSec?: number,
  ) {
    super(message)
  }
}

const STATUS_MAP: Record<number, Connectivity> = { 1: 'online', 2: 'offline', 3: 'sleep', 4: 'off' }
const SOURCE_MAP: Record<number, LocationSource> = { 1: 'gps', 2: 'wifi', 3: 'lbs', 99: 'unknown' }
const SOURCE_TO_CODE: Record<LocationSource, number> = { gps: 1, wifi: 2, lbs: 3, unknown: 99 }
const WARN_MAP: Record<number, AlarmType> = {
  1: 'sos',
  2: 'overspeed',
  3: 'low_battery',
  4: 'power_cut',
  5: 'vibration',
  6: 'light',
  101: 'geofence_enter',
  102: 'geofence_exit',
  [-1]: 'unknown',
}
const WARN_TO_CODE = Object.fromEntries(Object.entries(WARN_MAP).map(([k, v]) => [v, Number(k)])) as Record<AlarmType, number>

const PROVIDER_TZ_OFFSET_MS = 8 * 3600_000 // El proveedor trabaja en UTC+8

/** ISO -> "yyyy-MM-dd HH:mm:ss" en UTC+8 */
export function toProviderTime(iso: string): string {
  return new Date(new Date(iso).getTime() + PROVIDER_TZ_OFFSET_MS).toISOString().slice(0, 19).replace('T', ' ')
}
/** "yyyy-MM-dd HH:mm:ss" (UTC+8) -> ISO UTC */
export function fromProviderTime(s: string | null | undefined): string | null {
  if (!s) return null
  return new Date(s.replace(' ', 'T') + '+08:00').toISOString()
}

function splitRange(range: TimeRange, maxDays: number): TimeRange[] {
  const out: TimeRange[] = []
  const step = maxDays * 86400_000 - 1000
  let start = new Date(range.from).getTime()
  const end = new Date(range.to).getTime()
  while (start < end) {
    const to = Math.min(start + step, end)
    out.push({ from: new Date(start).toISOString(), to: new Date(to).toISOString() })
    start = to + 1000
  }
  return out
}

async function hmacSha256Base64(secret: string, message: string): Promise<string> {
  const enc = new TextEncoder()
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(message)))
  let bin = ''
  for (const b of sig) bin += String.fromCharCode(b)
  return btoa(bin)
}

/** Construye el string a firmar según la sección "签名生成步骤" de la documentación. */
export function buildSignBase(params: Record<string, string | undefined>): string {
  return Object.keys(params)
    .filter((k) => k !== 'X-Api-Signature')
    .sort()
    .filter((k) => params[k] != null && params[k] !== '')
    .map((k) => `${k}=${params[k]}`)
    .join('&')
}

function randomNonce(): string {
  return crypto.randomUUID().replace(/-/g, '')
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

export class CoreflyAdapter implements GpsProviderAdapter {
  readonly info = COREFLY_INFO
  private readonly fetchImpl: typeof fetch

  constructor(private readonly cfg: CoreflyConfig) {
    this.fetchImpl = cfg.fetchImpl ?? fetch.bind(globalThis)
  }

  private toWgs(lat: number, lng: number): [number, number] {
    return this.cfg.coordinatesAreBd09 === false ? [lat, lng] : bd09ToWgs84(lat, lng)
  }

  /** POST firmado. Reintenta solo errores de QPS / servicio de cuotas, regenerando nonce y firma. */
  private async post<T>(path: string, body: unknown, { retry = true } = {}): Promise<CoreflyEnvelope<T>> {
    const maxRetries = retry ? (this.cfg.maxRetries ?? 3) : 0
    const json = JSON.stringify(body)
    for (let attempt = 0; ; attempt++) {
      const timestamp = String(Date.now())
      const nonce = randomNonce()
      const signature = await hmacSha256Base64(
        this.cfg.appSecret,
        buildSignBase({ 'X-Api-Timestamp': timestamp, 'X-Api-Nonce': nonce, 'X-Api-AppKey': this.cfg.appKey, 'X-Api-Body': json }),
      )
      const res = await this.fetchImpl(`${this.cfg.baseUrl}/open-api/device${path}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Api-Timestamp': timestamp,
          'X-Api-Nonce': nonce,
          'X-Api-AppKey': this.cfg.appKey,
          'X-Api-Signature': signature,
        },
        body: json,
      })
      const payload = (await res.json().catch(() => ({}))) as CoreflyEnvelope<T>
      if (res.ok && payload.code === 200) return payload

      const retryAfter = Number(res.headers.get('Retry-After') ?? '') || undefined
      const err = new CoreflyApiError(payload.msg ?? res.statusText, res.status, payload.errorCode, retryAfter)
      const retryable = err.errorCode === 'OPEN_API_QPS_EXCEEDED' || err.errorCode === 'OPEN_API_QUOTA_SERVICE_UNAVAILABLE'
      if (!retryable || attempt >= maxRetries) throw err
      const backoff = Math.max((retryAfter ?? 1) * 1000, 2 ** attempt * 500) + Math.random() * 300
      await sleep(backoff)
    }
  }

  private mapDeviceInfo(d: any, deviceId: string): DeviceSnapshot {
    const hasFix = d.locationType !== 99 && d.latitude != null && d.longitude != null
    const [lat, lng] = hasFix ? this.toWgs(d.latitude, d.longitude) : [0, 0]
    const ts = fromProviderTime(d.gpsTime)
    return {
      deviceId,
      connectivity: STATUS_MAP[d.deviceStatus] ?? 'offline',
      moving: d.motionProhibition === 0,
      lastPosition:
        hasFix && ts
          ? {
              ts,
              lat,
              lng,
              speedKmh: d.speed ?? 0,
              heading: d.direction ?? 0,
              altitude: d.altitude,
              source: SOURCE_MAP[d.locationType] ?? 'unknown',
              acc: d.accStatus === 1,
              batteryPct: d.batteryPercentage,
              voltage: d.mainsVoltage,
              signal: d.CSQ,
            }
          : null,
      lastCommunication: fromProviderTime(d.communicationTime),
      batteryPct: d.batteryPercentage,
      externalVoltage: d.mainsVoltage,
      acc: d.accStatus === 1,
      charging: d.chargingStatus === 1,
      signal: d.CSQ,
      todayMileageM: d.todayMileage,
      totalMileageM: d.totalMileage,
      address: d.locationDesc,
      extra: {
        iccid: d.iccid ?? null,
        workMode: d.workModeName ?? d.workMode ?? null,
        staticDurationMin: d.staticDuration ?? null,
        expiryTime: d.expiryTime ?? null,
      },
    }
  }

  async getSnapshot(externalId: string): Promise<DeviceSnapshot> {
    const r = await this.post<any>('/getDeviceInfo', { imei: externalId })
    return this.mapDeviceInfo(r.data, externalId)
  }

  /**
   * La API no acepta una lista de IMEIs: se recorre `getDeviceInfoPage` (20 por página)
   * y se filtran los pedidos. Para cuentas grandes, el Ingestor debería usar directamente
   * `listDevices` y guardar todo lo que devuelva.
   */
  async getSnapshots(externalIds: string[]): Promise<DeviceSnapshot[]> {
    const wanted = new Set(externalIds)
    const out: DeviceSnapshot[] = []
    for (let page = 1; out.length < wanted.size; page++) {
      const r = await this.listDevices(page, 20)
      for (const d of r.items) if (wanted.has(d.externalId)) out.push(d)
      if (page * 20 >= r.total || !r.items.length) break
    }
    return out
  }

  /** Preferir este método para el polling masivo: 20 equipos por llamada en vez de 1. */
  async listDevices(pageNum: number, pageSize = 20) {
    const r = await this.post<any[]>('/getDeviceInfoPage', { pageNum, pageSize: Math.min(pageSize, 20) })
    return {
      total: r.total ?? 0,
      items: (r.rows ?? []).map((d) => ({ ...this.mapDeviceInfo(d, d.imei), externalId: d.imei as string, name: d.deviceName as string })),
    }
  }

  async getTrack(externalId: string, range: TimeRange, opts?: { sources?: LocationSource[] }): Promise<Position[]> {
    const out: Position[] = []
    for (const chunk of splitRange(range, this.info.capabilities.maxTrackRangeDays ?? 31)) {
      const r = await this.post<any[]>('/gpsTrackList', {
        imei: externalId,
        locationTypes: (opts?.sources ?? ['gps']).map((s) => SOURCE_TO_CODE[s]),
        startTime: toProviderTime(chunk.from),
        endTime: toProviderTime(chunk.to),
      })
      for (const p of r.data ?? []) {
        const [lat, lng] = this.toWgs(p.latitude, p.longitude)
        out.push({
          ts: fromProviderTime(p.dateTime)!,
          lat,
          lng,
          speedKmh: p.speed ?? 0,
          heading: p.direction ?? 0,
          altitude: p.altitude,
          source: SOURCE_MAP[p.locationType] ?? 'unknown',
          acc: p.acc === 1,
          batteryPct: p.batteryPercentage,
          voltage: p.mainsVoltage,
          signal: p.CSQ ?? p.csq,
        })
      }
    }
    return out
  }

  async getAlarms(externalId: string, range: TimeRange, opts?: { type?: AlarmType; page?: number; pageSize?: number }): Promise<Page<AlarmEvent>> {
    const r = await this.post<any[]>('/alarmist', {
      imei: externalId,
      warnType: opts?.type ? WARN_TO_CODE[opts.type] : undefined,
      startTime: toProviderTime(range.from),
      endTime: toProviderTime(range.to),
      pageNum: opts?.page ?? 1,
      pageSize: Math.min(opts?.pageSize ?? 50, 200),
    })
    return {
      total: r.total ?? 0,
      items: (r.rows ?? []).map((a) => {
        const [lat, lng] = a.latitude != null ? this.toWgs(a.latitude, a.longitude) : [undefined, undefined]
        return {
          id: `corefly:${a.alarmId}`,
          deviceId: externalId,
          type: WARN_MAP[a.warnType] ?? 'unknown',
          ts: fromProviderTime(a.alarmTime)!,
          lat,
          lng,
          speedKmh: a.speed ?? undefined,
          address: a.locationDesc,
        }
      }),
    }
  }

  async getMileage(externalId: string, range: TimeRange): Promise<number> {
    let total = 0
    for (const chunk of splitRange(range, 7)) {
      const r = await this.post<number>('/deviceMileage', {
        imei: externalId,
        beginTime: toProviderTime(chunk.from),
        endTime: toProviderTime(chunk.to),
      })
      total += r.data ?? 0
    }
    return total
  }

  /** Los comandos NO se reintentan automáticamente (ver doc: evitar control duplicado). */
  async sendCommand(externalId: string, cmd: CommandRequest) {
    const r = await this.post<string>('/sendCommand', { imei: externalId, content: cmd.payload }, { retry: false })
    return { ok: true, message: r.data ?? r.msg }
  }

  async reverseGeocode(lat: number, lng: number): Promise<string> {
    // Ojo: el proveedor espera BD09 y su cuota es baja (300/día en plan de prueba).
    // En producción se recomienda Amazon Location Service con caché propia.
    const r = await this.post<string>('/getLocationDesc', { latitude: lat, longitude: lng })
    return r.data ?? ''
  }
}
