/**
 * Adaptador para iTracksense OpenAPI.
 *
 * - Autenticación: POST /api/user/GetLoginToken {LoginName, PassWord} → token (180 días).
 *   Cada login emite un token nuevo, así que se cachea en un `TokenStore` compartido por
 *   cuenta (en producción: DynamoDB `provider_accounts`). Login perezoso y un único
 *   reintento con relogin cuando la API responde "Token invalid" (Code 401).
 * - Todas las respuestas vienen envueltas en {Code, Data, ErrMsg}; Code ≠ 200 → error tipado.
 * - Coordenadas WGS84 y horas UTC: no hay conversión geodésica.
 * - Batería, voltaje, señal y tipos de alarma vienen en texto libre (`StatusDes`, `AlarmType`).
 *
 * Usa solo `fetch`, por lo que corre igual en Lambda y en el navegador.
 * IMPORTANTE: en producción se ejecuta SOLO en el backend; la contraseña nunca llega al cliente.
 */
import type { AlarmEvent, AlarmType, DeviceSnapshot, LocationSource, Page, Position, TimeRange } from '../../domain'
import type { CommandRequest, CommandResponse, GpsProviderAdapter } from '../types'
import { ITRACKSENSE_INFO } from './info'

export interface TokenStore {
  get(): Promise<string | undefined>
  set(token: string): Promise<void>
  clear(): Promise<void>
}

export function memoryTokenStore(initial?: string): TokenStore {
  let t = initial
  return {
    get: async () => t,
    set: async (v) => void (t = v),
    clear: async () => void (t = undefined),
  }
}

export interface ITracksenseConfig {
  baseUrl?: string // por defecto https://openapi.itracksense.com
  loginName: string
  password: string
  tokenStore?: TokenStore
  fetchImpl?: typeof fetch
  /**
   * Desfase (minutos) del huso en que la API interpreta StartTime/EndTime. La doc dice que
   * las respuestas son UTC pero no aclara los parámetros: por defecto 0 (UTC), validar.
   */
  paramTzOffsetMin?: number
}

interface Envelope<T> {
  Code: number
  Data: T
  ErrMsg: string | null
}

export class ITracksenseApiError extends Error {
  constructor(
    message: string,
    readonly code: number,
    readonly path: string,
  ) {
    super(message)
  }
}

// ---------- Funciones puras (exportadas para pruebas) ----------

export interface ParsedStatus {
  voltage?: number
  batteryPct?: number
  gsm?: number
  satellites?: number
  moving?: boolean
  accOn?: boolean
  lbs?: boolean
}

/**
 * Interpreta el texto libre `StatusDes`, p.ej.
 * "Moving[7 mins 30 seconds],Upload [15 seconds],GSM network middle 20,Satellite middle 5, Main voltage 14.5V"
 */
export function parseStatusDes(text: string | null | undefined): ParsedStatus {
  const s = (text ?? '').toLowerCase()
  const out: ParsedStatus = {}
  const num = (re: RegExp) => {
    const m = s.match(re)
    return m ? Number(m[1]) : undefined
  }
  out.voltage = num(/main voltage\s*([\d.]+)\s*v/)
  out.batteryPct = num(/battery(?: level)?\s*([\d.]+)\s*%/)
  out.gsm = num(/(?:gsm|lte|4g|network)[a-z ]*?(\d+)/)
  out.satellites = num(/satellite[a-z ]*?(\d+)/)
  if (/\bmoving\b/.test(s)) out.moving = true
  else if (/\b(idle|static|stop|parking|acc off)\b/.test(s)) out.moving = false
  if (/acc on\b/.test(s)) out.accOn = true
  else if (/acc off\b/.test(s)) out.accOn = false
  if (/\blbs\b/.test(s)) out.lbs = true
  for (const k of Object.keys(out) as (keyof ParsedStatus)[]) if (out[k] === undefined || Number.isNaN(out[k])) delete out[k]
  return out
}

const ALARM_KEYWORDS: [RegExp, AlarmType][] = [
  [/sos|panic|emergency/, 'sos'],
  [/over ?speed|speeding/, 'overspeed'],
  [/low (?:battery|power|voltage)|battery low/, 'low_battery'],
  [/power (?:cut|off|disconnect)|cut ?off|main power|external power/, 'power_cut'],
  [/vibrat|shock|collision/, 'vibration'],
  [/light|tamper|disassembl|remov/, 'light'],
  [/(?:enter|in)(?:to)? ?(?:geo)?fence|enter (?:area|zone)/, 'geofence_enter'],
  [/(?:exit|out|leave)(?: of)? ?(?:geo)?fence|exit (?:area|zone)/, 'geofence_exit'],
]

/** Traduce el `AlarmType` en texto libre al enum canónico por palabras clave. */
export function mapAlarmType(text: string | null | undefined): AlarmType {
  const s = (text ?? '').toLowerCase()
  for (const [re, t] of ALARM_KEYWORDS) if (re.test(s)) return t
  return 'unknown'
}

/** ISO → "yyyy-MM-dd HH:mm:ss" en el huso de los parámetros */
export function toParamTime(iso: string, offsetMin = 0): string {
  return new Date(new Date(iso).getTime() + offsetMin * 60_000).toISOString().slice(0, 19).replace('T', ' ')
}

/** Las fechas de respuesta vienen como ISO UTC ("2026-07-21T02:48:52.000Z"); se toleran otros formatos */
export function fromApiTime(s: string | null | undefined): string | null {
  if (!s) return null
  const hasZone = /[zZ]|[+-]\d{2}:?\d{2}$/.test(s)
  const d = new Date(hasZone ? s : s.replace(' ', 'T') + 'Z')
  return Number.isNaN(d.getTime()) ? null : d.toISOString()
}

function splitByDay(range: TimeRange): TimeRange[] {
  const out: TimeRange[] = []
  let start = new Date(range.from).getTime()
  const end = new Date(range.to).getTime()
  while (start < end) {
    const to = Math.min(start + 86400_000 - 1000, end)
    out.push({ from: new Date(start).toISOString(), to: new Date(to).toISOString() })
    start = to + 1000
  }
  return out
}

const n = (v: unknown): number | undefined => {
  if (v === null || v === undefined || v === '') return undefined
  const x = Number(v)
  return Number.isFinite(x) ? x : undefined
}

// ---------- Adaptador ----------

export class ITracksenseAdapter implements GpsProviderAdapter {
  readonly info = ITRACKSENSE_INFO
  private readonly fetchImpl: typeof fetch
  private readonly tokens: TokenStore
  private readonly baseUrl: string
  private loginInFlight?: Promise<string>

  constructor(private readonly cfg: ITracksenseConfig) {
    this.fetchImpl = cfg.fetchImpl ?? fetch.bind(globalThis)
    this.tokens = cfg.tokenStore ?? memoryTokenStore()
    this.baseUrl = (cfg.baseUrl ?? 'https://openapi.itracksense.com').replace(/\/$/, '')
  }

  private async raw<T>(path: string, body: unknown, token?: string): Promise<Envelope<T>> {
    const res = await this.fetchImpl(`${this.baseUrl}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(token ? { Token: token } : {}) },
      body: JSON.stringify(body),
    })
    const env = (await res.json().catch(() => null)) as Envelope<T> | null
    if (!env) throw new ITracksenseApiError(`Respuesta inválida (HTTP ${res.status})`, res.status, path)
    return env
  }

  /** Login perezoso; si hay varias llamadas concurrentes, comparten el mismo login. */
  private async login(): Promise<string> {
    this.loginInFlight ??= (async () => {
      try {
        const env = await this.raw<string>('/api/user/GetLoginToken', { LoginName: this.cfg.loginName, PassWord: this.cfg.password })
        if (env.Code !== 200 || !env.Data) throw new ITracksenseApiError(env.ErrMsg ?? 'Login fallido', env.Code, '/api/user/GetLoginToken')
        await this.tokens.set(env.Data)
        return env.Data
      } finally {
        this.loginInFlight = undefined
      }
    })()
    return this.loginInFlight
  }

  private async call<T>(path: string, body: unknown): Promise<T> {
    let token = (await this.tokens.get()) ?? (await this.login())
    let env = await this.raw<T>(path, body, token)
    // 401 significa "Token invalid" en la mayoría de los endpoints, pero en algunos también
    // "parámetro inválido". Se reintenta UNA vez con token nuevo; si sigue en 401 se propaga.
    if (env.Code === 401) {
      await this.tokens.clear()
      token = await this.login()
      env = await this.raw<T>(path, body, token)
    }
    if (env.Code !== 200) throw new ITracksenseApiError(env.ErrMsg ?? `Error ${env.Code}`, env.Code, path)
    return env.Data
  }

  private mapCurrent(d: any): DeviceSnapshot {
    const st = parseStatusDes(d.StatusDes)
    const ts = fromApiTime(d.GPSTime)
    const lat = n(d.Lat)
    const lng = n(d.Lon)
    const hasFix = ts && lat !== undefined && lng !== undefined && !(lat === 0 && lng === 0)
    const speed = n(d.Speed) ?? 0
    const acc = d.Status === 1 || d.Status === '1'
    const battery = st.batteryPct ?? (n(d.Battery) !== undefined && n(d.Battery)! <= 100 ? n(d.Battery) : undefined)
    return {
      deviceId: String(d.SIM2),
      connectivity: Number(d.IsOnline) === 1 ? 'online' : 'offline',
      moving: st.moving ?? speed > 3,
      lastPosition: hasFix
        ? {
            ts: ts!,
            lat: lat!,
            lng: lng!,
            speedKmh: speed,
            heading: n(d.Direct) ?? 0,
            source: st.lbs ? 'lbs' : 'gps',
            acc,
            batteryPct: battery,
            voltage: st.voltage,
            signal: st.gsm,
          }
        : null,
      lastCommunication: fromApiTime(d.RcvTime) ?? ts,
      batteryPct: battery,
      externalVoltage: st.voltage,
      acc,
      signal: st.gsm,
      // Mileage aquí es el acumulado del equipo, en km
      totalMileageM: n(d.Mileage) !== undefined ? Math.round(n(d.Mileage)! * 1000) : undefined,
      extra: {
        plate: d.VehicleNum ?? null,
        sim: d.SIM ?? null,
        temperatureC: n(d.Temperature) ?? null,
        fuel: n(d.OilNum) ?? null,
        alarmActive: Number(d.IsAlarm) === 1,
        satellites: st.satellites ?? null,
        statusText: d.StatusDes ?? null,
      },
    }
  }

  // ---------- Lectura ----------

  async getSnapshot(externalId: string): Promise<DeviceSnapshot> {
    const [s] = await this.getSnapshots([externalId])
    if (!s) throw new ITracksenseApiError(`Sin datos para ${externalId}`, 404, '/api/vehicle/GetCurrentVehicleInfoByDeviceIDs')
    return s
  }

  /** Lista vacía = todos los equipos visibles para la cuenta (útil para el Ingestor). */
  async getSnapshots(externalIds: string[]): Promise<DeviceSnapshot[]> {
    const size = this.info.capabilities.snapshotBatchSize ?? 100
    const batches = externalIds.length ? [] as string[][] : [[]]
    for (let i = 0; i < externalIds.length; i += size) batches.push(externalIds.slice(i, i + size))
    const out: DeviceSnapshot[] = []
    for (const b of batches) {
      const data = await this.call<{ total: number; data: any[] }>('/api/vehicle/GetCurrentVehicleInfoByDeviceIDs', { DeviceIDs: b.join(',') })
      for (const d of data?.data ?? []) out.push(this.mapCurrent(d))
    }
    return out
  }

  async listDevices(page: number, pageSize: number) {
    const data = await this.call<{ total: number; data: any[] }>('/api/device/GetList', { PageIndex: page, PageSize: pageSize })
    return {
      total: data?.total ?? 0,
      items: (data?.data ?? []).map((d) => ({
        deviceId: String(d.DeviceID),
        externalId: String(d.DeviceID),
        name: d.VehiclePlate as string,
        connectivity: d.isOnline ? ('online' as const) : ('offline' as const),
        moving: false,
        lastPosition: null,
        lastCommunication: null,
        extra: { model: d.DeviceModel ?? null, alarmActive: !!d.isAlarm, notUsed: !!d.NoUsed },
      })),
    }
  }

  async getTrack(externalId: string, range: TimeRange, opts?: { sources?: LocationSource[] }): Promise<Position[]> {
    const wantLbs = !opts?.sources || opts.sources.some((s) => s !== 'gps')
    const off = this.cfg.paramTzOffsetMin ?? 0
    const out: Position[] = []
    for (const chunk of splitByDay(range)) {
      const data = await this.call<{ data: any[] }>('/api/vehicle/GetHistoryVehicleInfoAdv', {
        DeviceID: externalId,
        StartTime: toParamTime(chunk.from, off),
        EndTime: toParamTime(chunk.to, off),
        ContainZeroSpeed: true,
        ContainLBSLocation: wantLbs,
        ContainCorrectPath: false,
      })
      for (const p of data?.data ?? []) {
        const ts = fromApiTime(p.GPSTime)
        const lat = n(p.Lat)
        const lng = n(p.Lon)
        if (!ts || lat === undefined || lng === undefined) continue
        const flag = n(p.GPSFlag) ?? 1
        const source: LocationSource = flag % 2 === 1 ? 'gps' : 'lbs'
        if (opts?.sources && !opts.sources.includes(source)) continue
        const st = parseStatusDes(p.StatusDes)
        out.push({
          ts,
          lat,
          lng,
          speedKmh: n(p.Speed) ?? 0,
          heading: n(p.Direct) ?? 0,
          source,
          acc: p.Status === '1' || p.Status === 1,
          voltage: st.voltage,
          batteryPct: st.batteryPct,
          signal: st.gsm,
        })
      }
    }
    // Los tramos pueden solaparse en el borde: dedupe por timestamp
    const seen = new Set<string>()
    return out.sort((a, b) => a.ts.localeCompare(b.ts)).filter((p) => (seen.has(p.ts) ? false : (seen.add(p.ts), true)))
  }

  async getAlarms(externalId: string, range: TimeRange, opts?: { type?: AlarmType; page?: number; pageSize?: number }): Promise<Page<AlarmEvent>> {
    const off = this.cfg.paramTzOffsetMin ?? 0
    const data = await this.call<{ data: any[] }>('/api/vehicle/GetAlarmbyDeviceID', {
      DeviceIDs: externalId,
      StartTime: toParamTime(range.from, off),
      EndTime: toParamTime(range.to, off),
    })
    // La API no pagina ni filtra por tipo: se hace aquí
    let items: AlarmEvent[] = (data?.data ?? []).map((a) => {
      const ts = fromApiTime(a.GPSTime) ?? fromApiTime(a.RcvTime)!
      return {
        id: `itracksense:${a.DeviceID}:${ts}:${String(a.AlarmType ?? '').trim()}`,
        deviceId: externalId,
        type: mapAlarmType(a.AlarmType),
        ts,
        lat: n(a.Lat),
        lng: n(a.Lon),
        speedKmh: n(a.Speed),
        detail: String(a.AlarmType ?? '').trim() || undefined,
      }
    })
    if (opts?.type) items = items.filter((a) => a.type === opts.type)
    items.sort((a, b) => b.ts.localeCompare(a.ts))
    const size = opts?.pageSize ?? 50
    const page = opts?.page ?? 1
    return { total: items.length, items: items.slice((page - 1) * size, page * size) }
  }

  /** La API devuelve km como string; el modelo canónico usa metros. */
  async getMileage(externalId: string, range: TimeRange): Promise<number> {
    const off = this.cfg.paramTzOffsetMin ?? 0
    const km = await this.call<string>('/api/vehicle/GetMileByDeviceID', {
      DeviceID: externalId,
      StartTime: toParamTime(range.from, off),
      EndTime: toParamTime(range.to, off),
    })
    return Math.round((n(km) ?? 0) * 1000)
  }

  async getAddress(externalId: string): Promise<string> {
    // Formato: "(2020-07-23 13:44:52) 212 Meters, Kuming, Yunan" → se quita la fecha
    const s = await this.call<string>('/api/vehicle/GetObjectAddressByDeviceID', { DeviceID: externalId })
    return String(s ?? '').replace(/^\([^)]*\)\s*/, '')
  }

  // ---------- Control ----------

  /** Cada comando genérico va a su propio endpoint. Los comandos no se reintentan solos. */
  async sendCommand(externalId: string, cmd: CommandRequest) {
    switch (cmd.key) {
      case 'locate':
        await this.call('/api/SetCommand/SendQueryStatusCmd', { DeviceID: externalId })
        break
      case 'query_params':
        await this.call('/api/SetCommand/SendQueryParamCmd', { DeviceID: externalId })
        break
      case 'engine_cut':
        await this.call('/api/SetCommand/LockVehicleCmd', { DeviceID: externalId, LockVehicle: cmd.params.action !== 'restore' })
        break
      default:
        if (!cmd.payload) throw new ITracksenseApiError('Comando vacío', 400, '/api/SetCommand/SendTextCmd')
        await this.call('/api/SetCommand/SendTextCmd', { DeviceID: externalId, TextCommand: cmd.payload })
    }
    return { ok: true, message: 'Comando enviado; la respuesta del equipo llega al historial de mensajes' }
  }

  async getCommandResponses(externalId: string, since?: string): Promise<CommandResponse[]> {
    const rows = await this.call<any[]>('/api/vehicle/GetDeviceSendMsgRecords', { DeviceID: externalId })
    return (rows ?? [])
      .map((r) => ({
        id: String(r.RecID),
        direction: String(r.MsgType).toLowerCase() === 'send' ? ('sent' as const) : ('response' as const),
        body: String(r.MsgBody ?? '').trim(),
        ts: fromApiTime(r.SendTime) ?? '',
      }))
      .filter((r) => !since || r.ts > since)
      .sort((a, b) => a.ts.localeCompare(b.ts))
  }
}
