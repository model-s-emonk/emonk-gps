import type {
  AlarmEvent,
  AlarmType,
  DeviceSnapshot,
  Page,
  Position,
  TimeRange,
} from '../domain'

/**
 * Contrato que debe implementar cada fabricante/proveedor de equipos GPS.
 *
 * La plataforma solo habla con esta interfaz. Agregar un fabricante nuevo = escribir
 * un adaptador nuevo y registrarlo en `registry.ts`; el resto del sistema (UI, API,
 * almacenamiento) no cambia.
 */
export interface GpsProviderAdapter {
  readonly info: ProviderInfo

  /** Estado más reciente del equipo (posición, batería, conectividad...) */
  getSnapshot(externalId: string): Promise<DeviceSnapshot>

  /** Recorrido histórico. El adaptador se encarga de partir rangos largos según los límites del proveedor */
  getTrack(externalId: string, range: TimeRange, opts?: { sources?: Position['source'][] }): Promise<Position[]>

  getAlarms(
    externalId: string,
    range: TimeRange,
    opts?: { type?: AlarmType; page?: number; pageSize?: number },
  ): Promise<Page<AlarmEvent>>

  getMileage?(externalId: string, range: TimeRange): Promise<number>

  /** Traduce un comando genérico al formato del fabricante y lo envía */
  sendCommand(externalId: string, payload: string): Promise<{ ok: boolean; message: string }>

  /** Listado de equipos de la cuenta en el proveedor (para importación masiva) */
  listDevices?(page: number, pageSize: number): Promise<Page<DeviceSnapshot & { externalId: string; name?: string }>>

  reverseGeocode?(lat: number, lng: number): Promise<string>
}

export interface ProviderInfo {
  id: string
  name: string
  vendor: string
  /** Cómo llegan los datos: polling a una API REST, push (webhook) o socket TCP directo */
  ingestion: 'poll' | 'push' | 'tcp'
  capabilities: {
    track: boolean
    alarms: boolean
    mileage: boolean
    bms: boolean
    geocoding: boolean
    deviceListing: boolean
    /** Rango máximo por consulta de historial (días) */
    maxTrackRangeDays?: number
  }
  commands: CommandDefinition[]
  /** Campos de credenciales que requiere la integración (se guardan en Secrets Manager) */
  credentialFields: { key: string; label: string; secret?: boolean }[]
  models: string[]
  notes?: string
}

export interface CommandParam {
  key: string
  label: string
  type: 'number' | 'text' | 'select'
  options?: { value: string; label: string }[]
  min?: number
  max?: number
  default?: string | number
  unit?: string
}

/**
 * Comando de alto nivel. `build` genera el payload que entiende el fabricante.
 * `key` es estable entre proveedores (p.ej. "reboot"), para que la UI y la auditoría
 * no dependan del formato de cada marca.
 */
export interface CommandDefinition {
  key: string
  label: string
  description: string
  dangerous?: boolean
  params: CommandParam[]
  build(params: Record<string, string | number>): string
}
