/**
 * Modelo de dominio canónico de la plataforma.
 *
 * Todo lo que está en `src/core` es TypeScript puro (sin React ni APIs del navegador
 * más allá de `fetch`/WebCrypto), para poder reutilizarlo tal cual en las Lambdas.
 * Ningún tipo de este archivo depende de un fabricante concreto: los adaptadores en
 * `core/providers/*` traducen desde y hacia este modelo.
 */

export type ISODate = string

// ---------- Multi-tenant ----------

export type Role = 'platform_admin' | 'client_admin' | 'client_user'

export type CountryCode = 'CL' | 'MX' | 'AR'

export const COUNTRIES: Record<CountryCode, { name: string; flag: string; timezone: string; taxIdLabel: string; taxIdHint: string; plateHint: string }> = {
  CL: { name: 'Chile', flag: '🇨🇱', timezone: 'America/Santiago', taxIdLabel: 'RUT', taxIdHint: '76.123.456-7', plateHint: 'ABCD-12' },
  MX: { name: 'México', flag: '🇲🇽', timezone: 'America/Mexico_City', taxIdLabel: 'RFC', taxIdHint: 'ABC123456XY7', plateHint: 'ABC-123-D' },
  AR: { name: 'Argentina', flag: '🇦🇷', timezone: 'America/Argentina/Buenos_Aires', taxIdLabel: 'CUIT', taxIdHint: '30-12345678-9', plateHint: 'AB 123 CD' },
}

export type LogoBackground = 'light' | 'dark' | 'brand'

export interface Client {
  id: string
  name: string
  country: CountryCode
  /** Identificador fiscal según país (RUT, RFC, CUIT) */
  taxId: string
  contactName: string
  contactEmail: string
  phone?: string
  /**
   * Logo de la empresa (marca blanca). En la demo es un data URL guardado en localStorage;
   * en producción será la URL pública del archivo en S3/CloudFront.
   */
  logoUrl?: string
  /** Color primario de la marca (hex). Se usa en botones, menú activo y hovers */
  brandColor?: string
  /** Fondo sobre el que se muestra el logo en la barra lateral */
  logoBg?: LogoBackground
  active: boolean
  createdAt: ISODate
}

export interface User {
  id: string
  /** null para administradores de la plataforma */
  clientId: string | null
  name: string
  email: string
  role: Role
  active: boolean
  createdAt: ISODate
}

// ---------- Dispositivos ----------

export interface VehicleInfo {
  plate?: string
  brand?: string
  model?: string
  year?: number
  color?: string
  driver?: string
}

export interface DeviceSettings {
  /** Límite de velocidad para alarmas propias de la plataforma (km/h) */
  speedLimitKmh: number
  /** Intervalo de reporte deseado (segundos). Se envía como comando si el proveedor lo soporta */
  reportIntervalSec: number
  /** Minutos detenido para considerar una "parada" en el historial */
  stopThresholdMin: number
  timezone: string
}

export interface Device {
  id: string
  clientId: string
  /** Proveedor/fabricante: clave del adaptador en el registro de proveedores */
  providerId: string
  /** Identificador del equipo en la API del proveedor (IMEI en la mayoría de los casos) */
  externalId: string
  model: string
  /** Nombre visible: patente, nombre del cliente final, etc. */
  tagName: string
  tags: string[]
  vehicle: VehicleInfo
  simIccid?: string
  settings: DeviceSettings
  active: boolean
  createdAt: ISODate
}

// ---------- Telemetría ----------

export type LocationSource = 'gps' | 'wifi' | 'lbs' | 'unknown'
export type Connectivity = 'online' | 'offline' | 'sleep' | 'off'

/** Posición siempre en WGS84 (EPSG:4326). Los adaptadores convierten si el proveedor usa otro datum. */
export interface Position {
  ts: ISODate
  lat: number
  lng: number
  speedKmh: number
  heading: number
  altitude?: number
  source: LocationSource
  acc?: boolean
  batteryPct?: number
  voltage?: number
  signal?: number
}

export interface DeviceSnapshot {
  deviceId: string
  connectivity: Connectivity
  moving: boolean
  lastPosition: Position | null
  lastCommunication: ISODate | null
  batteryPct?: number
  externalVoltage?: number
  acc?: boolean
  charging?: boolean
  signal?: number
  todayMileageM?: number
  totalMileageM?: number
  address?: string
  /** Campos crudos que el proveedor expone y que no tienen equivalente canónico */
  extra?: Record<string, string | number | boolean | null>
}

/** Dato del estado del equipo tal como lo informa el proveedor (ficha del equipo) */
export interface DeviceStatusItem {
  key: string
  label: string
  value: string | number | boolean | null
  /** Cómo mostrar el valor; por defecto texto */
  kind?: 'text' | 'datetime' | 'date' | 'bool' | 'mono'
  hint?: string
}

/** Ficha del equipo consultada en vivo al proveedor (botón "Actualizar") */
export interface DeviceStatusReport {
  deviceId: string
  fetchedAt: ISODate
  /** Origen de los datos, p. ej. "18GPS · loadUser + GetAdvancedFunctionInfo" */
  source: string
  sections: { title: string; items: DeviceStatusItem[] }[]
  /** Avisos (p. ej. una consulta secundaria que falló) */
  warnings?: string[]
}

export type AlarmType =
  | 'sos'
  | 'overspeed'
  | 'low_battery'
  | 'power_cut'
  | 'vibration'
  | 'light'
  | 'geofence_enter'
  | 'geofence_exit'
  | 'unknown'

export interface AlarmEvent {
  id: string
  deviceId: string
  type: AlarmType
  ts: ISODate
  lat?: number
  lng?: number
  speedKmh?: number
  address?: string
  /** Texto original del proveedor, útil cuando el tipo no se pudo mapear */
  detail?: string
  acknowledged?: boolean
}

// ---------- Comandos ----------

export type CommandStatus = 'queued' | 'sent' | 'failed'

export interface CommandRecord {
  id: string
  deviceId: string
  commandKey: string
  params: Record<string, string | number>
  /** Payload final enviado al proveedor (p.ej. "reboot#") */
  rawPayload: string
  status: CommandStatus
  response?: string
  createdAt: ISODate
  createdBy: string
}

// ---------- Utilidades ----------

export interface Page<T> {
  items: T[]
  total: number
}

export interface TimeRange {
  from: ISODate
  to: ISODate
}

export const ALARM_LABELS: Record<AlarmType, string> = {
  sos: 'SOS',
  overspeed: 'Exceso de velocidad',
  low_battery: 'Batería baja',
  power_cut: 'Corte de alimentación',
  vibration: 'Vibración',
  light: 'Sensor de luz (apertura)',
  geofence_enter: 'Ingreso a geocerca',
  geofence_exit: 'Salida de geocerca',
  unknown: 'Desconocida',
}

export const CONNECTIVITY_LABELS: Record<Connectivity, string> = {
  online: 'En línea',
  offline: 'Sin conexión',
  sleep: 'Reposo profundo',
  off: 'Apagado',
}

export const ROLE_LABELS: Record<Role, string> = {
  platform_admin: 'Administrador plataforma',
  client_admin: 'Administrador cliente',
  client_user: 'Usuario',
}
