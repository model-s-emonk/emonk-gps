/**
 * Adaptador para 18GPS OpenAPI (https://apidoc.18gps.net:4443/web/#/645048599).
 *
 * - Todas las llamadas son GET a `/GetDataService.aspx?method=<método>&...`.
 * - Login `loginSystem` → `mds` (token) + `id` (ID de la unidad/cuenta). Se cachean en un
 *   `TokenStore` compartido por cuenta. `errorCode=403` = token vencido: relogin único.
 * - Con `mapType` vacío las coordenadas vienen en WGS84 (documentado para el listado;
 *   validar en historial y alarmas con datos reales).
 * - Tiempos en milisegundos UTC, salvo algunos campos de texto ("2026/11/17 09:16:48") cuyo
 *   huso no está documentado: `textTimeOffsetMin` (por defecto UTC+8, hora de China).
 * - Respuestas de estado en formato "key + records": un mapa nombre→índice y filas como arreglos.
 * - Límites: 60 llamadas/min en general y 30/min para historial; el adaptador espacia las
 *   llamadas de historial (`historyMinIntervalMs`).
 *
 * Usa solo `fetch`. IMPORTANTE: en producción se ejecuta SOLO en el backend.
 */
import type { AlarmEvent, AlarmType, Connectivity, DeviceSnapshot, DeviceStatusItem, DeviceStatusReport, LocationSource, Page, Position, TimeRange } from '../../domain'
import { haversine } from '../../geo'
import type { CommandRequest, CommandResponse, GpsProviderAdapter } from '../types'
import { GPS18_INFO } from './info'

export interface Gps18Session {
  mds: string
  /** ID de la unidad (cuenta) con la que se inició sesión */
  accountId: string
}

export interface SessionStore {
  get(): Promise<Gps18Session | undefined>
  set(s: Gps18Session): Promise<void>
  clear(): Promise<void>
}

export function memorySessionStore(initial?: Gps18Session): SessionStore {
  let s = initial
  return {
    get: async () => s,
    set: async (v) => void (s = v),
    clear: async () => void (s = undefined),
  }
}

export interface Gps18Config {
  baseUrl?: string // por defecto https://openapi.18gps.net
  loginName: string
  password: string
  /** Opcional en la doc pero recomendado ("应用域 ID") */
  apiKey?: string
  /** ENTERPRISE = cuenta de empresa (por defecto), USER = login de un solo equipo */
  loginType?: 'ENTERPRISE' | 'USER'
  /** Unidad cuyos equipos se leen; por defecto la de la cuenta logueada */
  unitId?: string
  sessionStore?: SessionStore
  fetchImpl?: typeof fetch
  textTimeOffsetMin?: number
  historyMinIntervalMs?: number
  /** Inyectable para pruebas */
  sleep?: (ms: number) => Promise<void>
}

export class Gps18ApiError extends Error {
  constructor(
    message: string,
    readonly code: string,
    readonly method: string,
  ) {
    super(message)
  }
}

// ---------- Funciones puras (exportadas para pruebas) ----------

const ONLINE_WINDOW_MS = 25 * 60_000

/** Convierte la respuesta "key + records" en objetos { campo: valor } */
export function recordsToObjects(block: { key?: Record<string, number>; records?: unknown[][] } | undefined): Record<string, any>[] {
  if (!block?.key || !block.records) return []
  const entries = Object.entries(block.key)
  return block.records.map((row) => Object.fromEntries(entries.map(([name, i]) => [name, row[i]])))
}

/**
 * Tipo de posición. Los equipos informan un número (0 GPS, 1 WiFi, 16 LBS, 20–33 GNSS…)
 * o, en algunos casos, el texto ("GPS").
 */
export function locationSource(v: unknown): LocationSource {
  const s = String(v ?? '').trim().toUpperCase()
  if (s === '') return 'unknown'
  if (s === 'WIFI' || s === '1') return 'wifi'
  if (s === 'LBS' || s === '16') return 'lbs'
  const n = Number(s)
  if (s === 'GPS' || s === 'BDS' || n === 0 || (n >= 20 && n <= 33)) return 'gps'
  return 'unknown'
}

/** Campos de la cadena `value#` / `statenumber`, en el orden que define la documentación */
export const VALUE_FIELDS = [
  'mileage', 'fuel', 'weight', 'temp1', 'backupBatteryPct', 'mainVoltage', 'satellites', 'gsm',
  'rotation', 'loadStatus', 'lockCount', 'temp2', 'temp3', 'temp4', 'altitude', 'locationType',
  'steps', 'vin', 'stateText',
] as const

export function parseValues(list: string[]): Partial<Record<(typeof VALUE_FIELDS)[number], string>> {
  const out: Partial<Record<(typeof VALUE_FIELDS)[number], string>> = {}
  VALUE_FIELDS.forEach((f, i) => {
    const v = list[i]
    if (v !== undefined && v !== '') out[f] = v
  })
  return out
}

/** Campos de la cadena `bool#` */
export const BOOL_FIELDS = ['acc', 'armed', 'fuelCut', 'charging', 'door', 'fixed', 'mainPower', 'platformArmed', 'platformHidden'] as const

export interface TrackPoint {
  ts: number
  lat: number
  lng: number
  speed: number
  heading: number
  bools: Partial<Record<(typeof BOOL_FIELDS)[number], boolean>>
  values: ReturnType<typeof parseValues>
}

/**
 * Formato de cada punto del historial:
 * "lng,lat,tsMs,velocidad,rumbo,bool#a|b|…$value#x|y|…,extra"; puntos separados por ";".
 */
export function parseTrackPoints(s: string | null | undefined): TrackPoint[] {
  if (!s) return []
  const out: TrackPoint[] = []
  for (const raw of s.split(';')) {
    const seg = raw.split(',')
    if (seg.length < 5) continue
    const [lng, lat, ts, speed, heading] = seg.slice(0, 5).map(Number)
    if (![lng, lat, ts].every(Number.isFinite)) continue
    const status = seg[5] ?? ''
    const boolPart = /bool#([^$]*)/.exec(status)?.[1] ?? ''
    const valuePart = /value#(.*)$/.exec(status)?.[1] ?? ''
    const bools: TrackPoint['bools'] = {}
    boolPart.split('|').forEach((b, i) => {
      if (b !== '' && BOOL_FIELDS[i]) bools[BOOL_FIELDS[i]] = b === '1'
    })
    out.push({ ts, lat, lng, speed: speed || 0, heading: heading || 0, bools, values: parseValues(valuePart.split('|')) })
  }
  return out
}

/** Códigos de alarma de la tabla del proveedor → enum canónico */
const ALARM_CODE_MAP: Record<number, AlarmType> = {
  1: 'sos',
  3: 'geofence_exit',
  4: 'geofence_enter',
  5: 'power_cut',
  6: 'overspeed',
  8: 'low_battery',
  9: 'vibration',
  17: 'vibration', // colisión
  35: 'light',
  38: 'light', // remoción / manipulación del equipo
}

/** Nombre en español de los códigos más comunes (el resto se guarda como "Código N") */
export const ALARM_CODE_NAMES: Record<number, string> = {
  1: 'SOS', 2: 'Alarma antirrobo', 3: 'Salida de geocerca', 4: 'Ingreso a geocerca', 5: 'Corte de alimentación',
  6: 'Exceso de velocidad', 7: 'Velocidad baja', 8: 'Batería baja', 9: 'Vibración', 10: 'Desplazamiento',
  11: 'Reinicio', 12: 'Entrada a zona sin señal', 13: 'Salida de zona sin señal', 14: 'Puerta abierta',
  15: 'Puerta cerrada', 16: 'Vehículo encendido', 17: 'Colisión', 18: 'Volcamiento', 20: 'Ralentí',
  21: 'Conducción con fatiga', 23: 'Remolque', 24: 'Detención prolongada', 26: 'Falla OBD', 27: 'Combustible',
  29: 'Voltaje alto', 33: 'Interferencia GPS', 34: 'Interferencia GSM', 35: 'Sensor de luz', 37: 'Equipo desconectado',
  38: 'Remoción del equipo', 39: 'Estacionado', 40: 'Interferencia GPS', 41: 'Encendido no autorizado',
}

export function mapAlarmCode(code: unknown): AlarmType {
  return ALARM_CODE_MAP[Number(code)] ?? 'unknown'
}

/** "2026/11/17 09:16:48" (huso de la plataforma) → ISO UTC */
export function fromTextTime(s: string | null | undefined, offsetMin: number): string | null {
  const m = /^(\d{4})\/(\d{1,2})\/(\d{1,2})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?)?$/.exec(String(s ?? '').trim())
  if (!m) return null
  const utc = Date.UTC(+m[1], +m[2] - 1, +m[3], +(m[4] ?? 0), +(m[5] ?? 0), +(m[6] ?? 0)) - offsetMin * 60_000
  return new Date(utc).toISOString()
}

const msToIso = (v: unknown): string | null => {
  const n = Number(v)
  return Number.isFinite(n) && n > 0 ? new Date(n).toISOString() : null
}

const num = (v: unknown): number | undefined => {
  if (v === null || v === undefined || v === '') return undefined
  const x = Number(v)
  return Number.isFinite(x) ? x : undefined
}

/** Fila del listado / última posición → snapshot canónico */
export function mapStateRecord(r: Record<string, any>): DeviceSnapshot & { externalId: string; name?: string; providerDeviceId?: string } {
  const values = parseValues(String(r.statenumber ?? '').split(','))
  const serverTime = num(r.server_time) ?? Date.now()
  const heart = num(r.heart_time) ?? 0
  const speed = num(r.su) ?? 0
  const online = heart > 0 && serverTime - heart < ONLINE_WINDOW_MS
  let connectivity: Connectivity = online ? 'online' : 'offline'
  if (speed === -9 && !online) connectivity = 'off' // nunca activado
  const fixTs = msToIso(r.sys_time)
  const lat = num(r.weidu)
  const lng = num(r.jingdu)
  const hasFix = !!fixTs && lat !== undefined && lng !== undefined && !(lat === 0 && lng === 0)
  const voltage = num(values.mainVoltage)
  const battery = num(values.backupBatteryPct)
  const gsm = num(values.gsm)
  const odometer = num(values.mileage)
  return {
    deviceId: String(r.sim_id),
    externalId: String(r.sim_id),
    providerDeviceId: r.user_id ? String(r.user_id) : undefined,
    name: r.user_name ? String(r.user_name) : undefined,
    connectivity,
    moving: online && speed > 0,
    lastPosition: hasFix
      ? {
          ts: fixTs!,
          lat: lat!,
          lng: lng!,
          speedKmh: Math.max(0, speed),
          heading: num(r.hangxiang) ?? 0,
          altitude: num(values.altitude),
          source: locationSource(values.locationType),
          batteryPct: battery,
          voltage,
          signal: gsm,
        }
      : null,
    lastCommunication: msToIso(r.heart_time) ?? msToIso(r.datetime),
    batteryPct: battery,
    externalVoltage: voltage,
    signal: gsm,
    // El odómetro viene sin unidad documentada: se expone crudo en `extra` hasta validarlo
    extra: {
      plate: r.plateNumber || null,
      model: r.product_type ?? null,
      sim: r.sim || null,
      unit: r.deptname ?? null,
      expiresAt: msToIso(r.expire_date),
      satellites: num(values.satellites) ?? null,
      odometerRaw: odometer ?? null,
      stateText: values.stateText ?? null,
      statusBits: r.status ?? null,
      precision: num(r.precision) ?? null,
    },
  }
}

// ---------- Ficha del equipo (loadUser + GetAdvancedFunctionInfo) ----------

const ONLINE_TEXT_WINDOW_MS = ONLINE_WINDOW_MS

/** "2026/12/16" → "2026-12-16" (fecha sin hora) */
function textDate(s: unknown): string | null {
  const m = /^(\d{4})\/(\d{1,2})\/(\d{1,2})/.exec(String(s ?? '').trim())
  return m ? `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}` : null
}

const text = (v: unknown): string | null => {
  const s = String(v ?? '').trim()
  return s === '' || s === 'null' ? null : s
}

/** Segundos → "2 min", "1 h", "1 día"… */
export function fmtSeconds(sec: number): string {
  if (sec <= 0) return 'Apagado'
  if (sec % 86400 === 0) return `${sec / 86400} ${sec === 86400 ? 'día' : 'días'}`
  if (sec % 3600 === 0) return `${sec / 3600} h`
  if (sec % 60 === 0) return `${sec / 60} min`
  return `${sec} s`
}

/**
 * Respuesta de `loadUser` (ficha) y, opcional, de `GetAdvancedFunctionInfo` (ajustes de la
 * plataforma) → secciones para la UI. Las horas de texto vienen en el huso de la plataforma.
 */
export function mapDeviceStatus(u: Record<string, any>, adv: Record<string, any> | undefined, offsetMin: number, nowMs = Date.now()): DeviceStatusReport['sections'] {
  const t = (v: unknown) => fromTextTime(text(v), offsetMin)
  const heart = t(u.heart_time)
  const online = adv?.IsOnline !== undefined ? adv.IsOnline === true || adv.IsOnline === 'true' : heart ? nowMs - new Date(heart).getTime() < ONLINE_TEXT_WINDOW_MS : null
  // En algunos modelos `su` trae el ICCID de la SIM (en el listado es la velocidad)
  const iccid = /^89\d{15,19}[0-9A-F]?$/i.test(String(u.su ?? '')) ? String(u.su) : null
  const [lng, lat] = String(u.jingwei ?? '').split(';').map(Number)
  const coords = Number.isFinite(lat) && Number.isFinite(lng) && !(lat === 0 && lng === 0) ? `${lat.toFixed(6)}, ${lng.toFixed(6)}` : null
  const speedLimit = num(u.sudu)
  const items = (list: (DeviceStatusItem | false)[]) => list.filter((x): x is DeviceStatusItem => !!x && x.value !== null && x.value !== undefined)

  const sections: DeviceStatusReport['sections'] = [
    {
      title: 'Equipo',
      items: items([
        { key: 'name', label: 'Nombre en el proveedor', value: text(u.user_name) },
        { key: 'imei', label: 'IMEI', value: text(u.sim_id), kind: 'mono' },
        { key: 'model', label: 'Modelo', value: text(u.showMacName) ?? text(u.product_type) },
        { key: 'firmware', label: 'Firmware', value: text(u.macVersion), kind: 'mono' },
        { key: 'plate', label: 'Patente (proveedor)', value: text(u.sex) },
        { key: 'phone', label: 'N.º de la SIM', value: text(u.phone), kind: 'mono' },
        { key: 'iccid', label: 'ICCID de la SIM', value: iccid, kind: 'mono' },
        { key: 'remark', label: 'Observaciones', value: text(u.deviceRemark) ?? text(u.remark) },
      ]),
    },
    {
      title: 'Estado',
      items: items([
        { key: 'online', label: 'En línea', value: online, kind: 'bool', hint: 'Último latido hace menos de 25 min' },
        { key: 'heart', label: 'Último latido (heartbeat)', value: heart, kind: 'datetime', hint: 'Última vez que el equipo se comunicó, aunque no envíe posición' },
        { key: 'fix', label: 'Última posición (GPS)', value: t(u.sys_time), kind: 'datetime' },
        { key: 'update', label: 'Última actualización', value: t(u.datetime), kind: 'datetime' },
        { key: 'coords', label: 'Coordenadas', value: coords, kind: 'mono' },
      ]),
    },
    {
      title: 'Servicio',
      items: items([
        { key: 'factory', label: 'Fabricación', value: textDate(u.factory_date), kind: 'date' },
        { key: 'activated', label: 'Activación', value: textDate(u.use_time), kind: 'date' },
        { key: 'userExpires', label: 'Vencimiento (usuario)', value: textDate(u.out_time), kind: 'date' },
        { key: 'platformExpires', label: 'Vencimiento (plataforma)', value: textDate(u.create_time), kind: 'date' },
      ]),
    },
  ]

  const cfg: (DeviceStatusItem | false)[] = [
    { key: 'speedLimit', label: 'Límite de velocidad', value: speedLimit === undefined ? null : speedLimit > 0 ? `${speedLimit} km/h` : 'Sin límite' },
    { key: 'offlineAlarm', label: 'Alarma por desconexión', value: adv ? adv.OffLineAlarm === true : Number(u.alarm) === 1, kind: 'bool' },
  ]
  if (adv) {
    const times = String(adv.TimeSet ?? '').split(',').map(Number).filter((n) => Number.isFinite(n))
    cfg.push(
      { key: 'lbs', label: 'Posición por antenas (LBS)', value: adv.LbsOpen === true, kind: 'bool' },
      { key: 'wifi', label: 'Posición por WiFi', value: adv.WifiOpen === true, kind: 'bool' },
      { key: 'quick', label: 'Posicionamiento rápido', value: adv.QuickPosiOpen === true, kind: 'bool' },
      { key: 'powerCut', label: 'Alarma por corte de alimentación', value: adv.IsOffAlarm === true, kind: 'bool' },
      { key: 'acc', label: 'Alarma de contacto (ACC)', value: Number(adv.AccAlarm) === 1, kind: 'bool' },
      Number(adv.LowBatteryAlarmVal) > 0 && { key: 'lowBattery', label: 'Umbral batería baja', value: `${adv.LowBatteryAlarmVal}%` },
      Number(adv.OffLineTimeM) > 0 && { key: 'offlineAfter', label: 'Desconexión después de', value: `${adv.OffLineTimeM} min` },
      Number(adv.StopTime) > 0 && { key: 'stopTime', label: 'Tiempo para considerar parada', value: fmtSeconds(Number(adv.StopTime)) },
      Number(adv.IdleDuration) > 0 && { key: 'idle', label: 'Ralentí después de', value: fmtSeconds(Number(adv.IdleDuration)) },
      times.length > 0 && {
        key: 'timeSet',
        label: 'Intervalos que ofrece la plataforma',
        value: times.map(fmtSeconds).join(', '),
        hint: 'Lista de opciones del proveedor; la API no informa cuál está activa en el equipo',
      },
    )
  }
  sections.push({ title: 'Ajustes en 18GPS', items: items(cfg) })
  return sections.filter((s) => s.items.length)
}

const ALL_ALARM_CODES = Array.from({ length: 150 }, (_, i) => i).join(',')

// ---------- Adaptador ----------

export class Gps18Adapter implements GpsProviderAdapter {
  readonly info = GPS18_INFO
  private readonly fetchImpl: typeof fetch
  private readonly sessions: SessionStore
  private readonly baseUrl: string
  private readonly sleep: (ms: number) => Promise<void>
  private loginInFlight?: Promise<Gps18Session>
  private lastHistoryCall = 0
  /** IMEI → ID interno del proveedor (lo piden algunos métodos, como alarmas) */
  private readonly idCache = new Map<string, string>()

  constructor(private readonly cfg: Gps18Config) {
    this.fetchImpl = cfg.fetchImpl ?? fetch.bind(globalThis)
    this.sessions = cfg.sessionStore ?? memorySessionStore()
    this.baseUrl = (cfg.baseUrl ?? 'https://openapi.18gps.net').replace(/\/$/, '')
    this.sleep = cfg.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)))
  }

  private get textOffset() {
    return this.cfg.textTimeOffsetMin ?? 480
  }

  private async get<T = any>(method: string, params: Record<string, string | number | boolean | undefined>): Promise<T> {
    const qs = new URLSearchParams({ method })
    for (const [k, v] of Object.entries(params)) if (v !== undefined) qs.set(k, String(v))
    const res = await this.fetchImpl(`${this.baseUrl}/GetDataService.aspx?${qs}`, { method: 'GET' })
    const text = await res.text()
    if (!res.ok) throw new Gps18ApiError(`HTTP ${res.status}`, String(res.status), method)
    try {
      return JSON.parse(text) as T
    } catch {
      // Algunos métodos (historial alternativo) devuelven texto plano
      return text as unknown as T
    }
  }

  private static failure(body: any): { code: string; msg: string } | null {
    if (!body || typeof body !== 'object') return null
    const code = body.errorCode !== undefined && body.errorCode !== null ? String(body.errorCode) : undefined
    const success = body.success
    if ((code && code !== '200') || success === false || success === 'false') {
      return { code: code ?? '500', msg: String(body.errorDescribe || body.msg || `Error ${code ?? ''}`).trim() }
    }
    return null
  }

  /** Login perezoso; las llamadas concurrentes comparten el mismo login. */
  async login(): Promise<Gps18Session> {
    this.loginInFlight ??= (async () => {
      try {
        const body = await this.get('loginSystem', {
          LoginName: this.cfg.loginName,
          LoginPassword: this.cfg.password,
          LoginType: this.cfg.loginType ?? 'ENTERPRISE',
          language: 'en',
          apply: 'APP',
          ISMD5: 0,
          ApiKey: this.cfg.apiKey,
        })
        const fail = Gps18Adapter.failure(body)
        if (fail || !body?.mds) throw new Gps18ApiError(fail?.msg || body?.msg || 'Login fallido', fail?.code ?? String(body?.errorCode ?? '500'), 'loginSystem')
        const s = { mds: String(body.mds), accountId: String(body.id) }
        await this.sessions.set(s)
        return s
      } finally {
        this.loginInFlight = undefined
      }
    })()
    return this.loginInFlight
  }

  private async session(): Promise<Gps18Session> {
    return (await this.sessions.get()) ?? (await this.login())
  }

  /** Llamada autenticada con un único relogin si el token venció (403). */
  private async call<T = any>(method: string, params: (s: Gps18Session) => Record<string, string | number | boolean | undefined>): Promise<T> {
    let s = await this.session()
    let body = await this.get<T>(method, { ...params(s), mds: s.mds })
    if (Gps18Adapter.failure(body)?.code === '403') {
      await this.sessions.clear()
      s = await this.login()
      body = await this.get<T>(method, { ...params(s), mds: s.mds })
    }
    const fail = Gps18Adapter.failure(body)
    if (fail) throw new Gps18ApiError(fail.msg, fail.code, method)
    return body
  }

  // ---------- Lectura ----------

  /** Todos los equipos de la unidad con su último estado, en una llamada (máx. 2.500). */
  async listAll(): Promise<ReturnType<typeof mapStateRecord>[]> {
    const body = await this.call('getDeviceListByCustomId', (s) => ({ id: this.cfg.unitId ?? s.accountId, mapType: '' }))
    const rows = (body?.data ?? []).flatMap((b: any) => recordsToObjects(b))
    const out = rows.filter((r: any) => r.sim_id).map(mapStateRecord)
    for (const d of out) if (d.providerDeviceId) this.idCache.set(d.externalId, d.providerDeviceId)
    return out
  }

  /** Unidades (subcuentas) directas de la cuenta; útil para mapear clientes */
  async listUnits(): Promise<{ id: string; name: string; deviceCount: number; hasChildren: boolean }[]> {
    const body = await this.call('GetCustomTreeById', (s) => ({ id: this.cfg.unitId ?? s.accountId }))
    return (body?.data ?? []).map((u: any) => ({ id: String(u.id), name: String(u.deptName ?? u.userName ?? ''), deviceCount: Number(u.deviceCount ?? 0), hasChildren: u.isParent === 1 }))
  }

  async getSnapshot(externalId: string): Promise<DeviceSnapshot> {
    const [s] = await this.getSnapshots([externalId])
    if (!s) throw new Gps18ApiError(`Equipo ${externalId} no encontrado en la cuenta`, '2000', 'getDeviceListByCustomId')
    return s
  }

  /** Una sola llamada para toda la cuenta; se filtra lo pedido (lista vacía = todos). */
  async getSnapshots(externalIds: string[]): Promise<DeviceSnapshot[]> {
    const all = await this.listAll()
    if (!externalIds.length) return all
    const wanted = new Set(externalIds)
    return all.filter((d) => wanted.has(d.externalId))
  }

  /** Ficha en vivo: `loadUser` y, si responde, `GetAdvancedFunctionInfo` (ambos piden el ID interno). */
  async getDeviceStatus(externalId: string): Promise<Omit<DeviceStatusReport, 'deviceId'>> {
    const userId = await this.providerId(externalId)
    const [detail, adv] = await Promise.allSettled([
      this.call('loadUser', () => ({ user_id: userId })),
      this.call('GetAdvancedFunctionInfo', () => ({ userid: userId })),
    ])
    if (detail.status === 'rejected') throw detail.reason
    const u = detail.value?.data?.[0]
    if (!u) throw new Gps18ApiError(`El proveedor no devolvió la ficha del equipo ${externalId}`, '2000', 'loadUser')
    const a = adv.status === 'fulfilled' ? adv.value?.data?.[0] : undefined
    const warnings = adv.status === 'rejected' ? [`No se pudieron leer los ajustes avanzados: ${(adv.reason as Error).message}`] : undefined
    return {
      fetchedAt: new Date().toISOString(),
      source: `18GPS · loadUser${a ? ' + GetAdvancedFunctionInfo' : ''}`,
      sections: mapDeviceStatus(u, a, this.textOffset),
      warnings,
    }
  }

  async listDevices(page: number, pageSize: number) {
    const all = await this.listAll()
    return { total: all.length, items: all.slice((page - 1) * pageSize, page * pageSize) }
  }

  private async providerId(externalId: string): Promise<string> {
    if (!this.idCache.has(externalId)) await this.listAll()
    const id = this.idCache.get(externalId)
    if (!id) throw new Gps18ApiError(`Equipo ${externalId} no encontrado en la cuenta`, '2000', 'getDeviceListByCustomId')
    return id
  }

  /** Puntos crudos del historial, paginando de a 1.000 y respetando 30 llamadas/min. */
  async getTrackPoints(externalId: string, range: TimeRange, opts?: { includeLbs?: boolean }): Promise<TrackPoint[]> {
    const end = new Date(range.to).getTime()
    let from = new Date(range.from).getTime()
    const seen = new Set<number>()
    const out: TrackPoint[] = []
    for (let guard = 0; guard < 500; guard++) {
      const wait = this.lastHistoryCall + (this.cfg.historyMinIntervalMs ?? 2100) - Date.now()
      if (wait > 0) await this.sleep(wait)
      this.lastHistoryCall = Date.now()
      const body = await this.call('getHistoryMByMUtcNew', () => ({
        macid: externalId,
        mapType: '',
        from,
        to: end,
        playLBS: opts?.includeLbs ?? true,
      }))
      const page = (body?.data ?? []).flatMap((d: any) => parseTrackPoints(d?.Point))
      for (const p of page) if (!seen.has(p.ts)) (seen.add(p.ts), out.push(p))
      if (page.length < 1000) break
      const maxTs = Math.max(...page.map((p: TrackPoint) => p.ts))
      if (maxTs <= from) break
      from = maxTs
    }
    return out.sort((a, b) => a.ts - b.ts)
  }

  async getTrack(externalId: string, range: TimeRange, opts?: { sources?: LocationSource[] }): Promise<Position[]> {
    const includeLbs = !opts?.sources || opts.sources.some((s) => s !== 'gps')
    const points = await this.getTrackPoints(externalId, range, { includeLbs })
    return points
      .map((p): Position => ({
        ts: new Date(p.ts).toISOString(),
        lat: p.lat,
        lng: p.lng,
        speedKmh: p.speed,
        heading: p.heading,
        altitude: num(p.values.altitude),
        source: locationSource(p.values.locationType ?? 'GPS'),
        acc: p.bools.acc,
        voltage: num(p.values.mainVoltage),
        batteryPct: num(p.values.backupBatteryPct),
        signal: num(p.values.gsm),
      }))
      .filter((p) => !opts?.sources || opts.sources.includes(p.source))
  }

  /** Distancia recorrida (m) calculada sobre los puntos GPS del historial. */
  async getMileage(externalId: string, range: TimeRange): Promise<number> {
    const pts = await this.getTrack(externalId, range, { sources: ['gps'] })
    let m = 0
    for (let i = 1; i < pts.length; i++) {
      const d = haversine(pts[i - 1].lat, pts[i - 1].lng, pts[i].lat, pts[i].lng)
      if (d < 5000) m += d // descarta saltos imposibles entre puntos
    }
    return Math.round(m)
  }

  /** Historial de alarmas de un equipo (alarmOperation). */
  async getAlarms(externalId: string, range: TimeRange, opts?: { type?: AlarmType; page?: number; pageSize?: number }): Promise<Page<AlarmEvent>> {
    const userid = await this.providerId(externalId)
    const body = await this.call('alarmOperation', (s) => ({
      alarmType: ALL_ALARM_CODES,
      enterprise_id: this.cfg.unitId ?? s.accountId,
      userid,
      beginTime: new Date(range.from).getTime(),
      endTime: new Date(range.to).getTime(),
    }))
    let items: AlarmEvent[] = (body?.data ?? []).map((a: any) => {
      const code = Number(a.classify)
      return {
        id: `gps18:${a.id}`,
        deviceId: externalId,
        type: mapAlarmCode(code),
        ts: fromTextTime(a.ptime, this.textOffset) ?? fromTextTime(a.addtime, this.textOffset) ?? new Date().toISOString(),
        lat: num(a.lat),
        lng: num(a.lon),
        speedKmh: num(a.speed),
        detail: ALARM_CODE_NAMES[code] ?? `Código ${code}`,
        acknowledged: Number(a.status) !== 0,
      }
    })
    if (opts?.type) items = items.filter((a) => a.type === opts.type)
    items.sort((a, b) => b.ts.localeCompare(a.ts))
    const size = opts?.pageSize ?? 50
    const page = opts?.page ?? 1
    return { total: items.length, items: items.slice((page - 1) * size, page * size) }
  }

  /**
   * Alarmas nuevas de toda la cuenta desde `sinceMs` (queryLocalAlarmInfoUtc, máx. 150 por
   * llamada). Devuelve el cursor para la próxima consulta: es el flujo de alarmas del Ingestor.
   */
  async pollAlarms(sinceMs: number): Promise<{ items: AlarmEvent[]; cursor: number }> {
    const body = await this.call('queryLocalAlarmInfoUtc', (s) => ({
      school_id: this.cfg.unitId ?? s.accountId,
      type: 'custom',
      max_time: sinceMs,
      timestamp: Date.now(),
    }))
    let cursor = sinceMs
    const items: AlarmEvent[] = (body?.rows ?? []).map((a: any) => {
      const code = Number(a.type_id)
      const ts = Number(a.send_time) || Number(a.gps_time)
      if (ts > cursor) cursor = ts
      return {
        id: `gps18:${a.id}`,
        deviceId: String(a.macid),
        type: mapAlarmCode(code),
        ts: new Date(ts).toISOString(),
        lat: num(a.weidu),
        lng: num(a.jingdu),
        speedKmh: num(a.speed),
        detail: ALARM_CODE_NAMES[code] ?? `Código ${code}`,
        acknowledged: Number(a.status) !== 0,
      }
    })
    return { items, cursor }
  }

  // ---------- Control ----------

  /**
   * `payload` = "CMD" o "CMD parámetros" (lo genera `CommandDefinition.build`). Si el equipo
   * está desconectado el proveedor deja el comando en cola y lo ejecuta al reconectarse.
   */
  async sendCommand(externalId: string, cmd: CommandRequest) {
    const [name, ...rest] = cmd.payload.trim().split(' ')
    if (!name) throw new Gps18ApiError('Comando vacío', '400', 'SendCommands')
    const body = await this.call('SendCommands', () => ({ macid: externalId, cmd: name, param: rest.join(' ') || undefined }))
    const r = body?.data?.[0] ?? {}
    const status = String(r.ReturnMsg ?? '')
    const queued = status === 'USER_LEAVE' || /not online/i.test(status)
    const ok = queued || status === 'SEND_SUCCESS' || status === 'SEND_OK'
    const MESSAGES: Record<string, string> = {
      SEND_SUCCESS: 'Comando aceptado por el equipo',
      SEND_OK: 'Comando enviado',
      PWD_ERROR: 'Contraseña del equipo incorrecta',
      PERMISSIONS: 'La cuenta es de prueba y no puede enviar comandos',
      Nonsupport: 'El equipo no soporta este comando',
      DeviceNot: 'El equipo no existe',
      Cmd_ExceedLength: 'Cola de comandos llena; reintentar más tarde',
    }
    const message = queued ? 'Equipo desconectado: el comando quedó en cola y se ejecutará al reconectarse' : (MESSAGES[status] ?? `Respuesta del proveedor: ${status || 'sin estado'}`)
    return { ok, message: r.CmdNo ? `${message} (n.º ${r.CmdNo})` : message, commandNo: r.CmdNo as string | undefined }
  }

  /** Resultado de un comando concreto por su número de recibo */
  async getCommandResult(externalId: string, cmdNo: string): Promise<{ executed: boolean; response?: string }> {
    const body = await this.call('GetCommandResults', () => ({ macid: externalId, cmdNo }))
    const r = body?.data?.[0] ?? {}
    return { executed: r.Status === true || r.Status === 'true', response: r.ResponseMsg ?? r.CmdResult ?? undefined }
  }

  async getCommandResponses(externalId: string, since?: string): Promise<CommandResponse[]> {
    const body = await this.call('GetSendCmdList', () => ({ macid: externalId, count: 50 }))
    return (body?.data ?? [])
      .map((r: any) => ({
        id: String(r.SendTime ?? r.AddTime),
        direction: (r.Msg ? 'response' : 'sent') as CommandResponse['direction'],
        body: [r.Describe, r.Param, r.IsOK && r.IsOK !== 'Null' ? `→ ${r.IsOK}` : '', r.Msg].filter(Boolean).join(' '),
        ts: msToIso(r.SendTime ?? r.AddTime) ?? '',
      }))
      .filter((r: CommandResponse) => !since || r.ts > since)
      .sort((a: CommandResponse, b: CommandResponse) => a.ts.localeCompare(b.ts))
  }
}
