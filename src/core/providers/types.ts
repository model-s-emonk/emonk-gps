import type {
  AlarmEvent,
  AlarmType,
  DeviceSnapshot,
  DeviceStatusReport,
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
 *
 * Quién lo usa (ver docs/ARCHITECTURE.md → Ingesta):
 * - Métodos de LECTURA (snapshots, track, alarmas, kilometraje, listado): solo el Ingestor,
 *   que guarda todo en nuestra base. La UI y la API pública nunca los llaman directo.
 * - Métodos de CONTROL (sendCommand, getCommandResponses): el Command service, en vivo.
 */
export interface GpsProviderAdapter {
  readonly info: ProviderInfo

  // ---------- Lectura (Ingestor) ----------

  /** Estado más reciente de un equipo. Atajo de `getSnapshots`. */
  getSnapshot(externalId: string): Promise<DeviceSnapshot>

  /**
   * Estado de varios equipos en una sola pasada. El adaptador agrupa en lotes de
   * `info.capabilities.snapshotBatchSize`. Los equipos sin datos se omiten del resultado.
   */
  getSnapshots?(externalIds: string[]): Promise<DeviceSnapshot[]>

  /** Recorrido histórico. El adaptador se encarga de partir rangos largos según los límites del proveedor */
  getTrack(externalId: string, range: TimeRange, opts?: { sources?: Position['source'][] }): Promise<Position[]>

  getAlarms(
    externalId: string,
    range: TimeRange,
    opts?: { type?: AlarmType; page?: number; pageSize?: number },
  ): Promise<Page<AlarmEvent>>

  getMileage?(externalId: string, range: TimeRange): Promise<number>

  /** Listado de equipos de la cuenta en el proveedor (para importación masiva) */
  listDevices?(page: number, pageSize: number): Promise<Page<DeviceSnapshot & { externalId: string; name?: string }>>

  reverseGeocode?(lat: number, lng: number): Promise<string>

  /**
   * Ficha completa del equipo consultada en vivo (modelo, firmware, SIM, vencimientos,
   * configuración de la plataforma…). Sin caché: la UI la pide al abrir y con "Actualizar".
   */
  getDeviceStatus?(externalId: string): Promise<Omit<DeviceStatusReport, 'deviceId'>>

  /** Dirección actual resuelta por el proveedor a partir del equipo (no de una coordenada) */
  getAddress?(externalId: string): Promise<string>

  // ---------- Control (Command service, en vivo) ----------

  /**
   * Envía un comando. `key` identifica el comando genérico (para proveedores que usan un
   * endpoint distinto por comando) y `payload` es lo que generó `CommandDefinition.build`.
   */
  sendCommand(externalId: string, cmd: CommandRequest): Promise<{ ok: boolean; message: string }>

  /** Mensajes enviados al equipo y sus respuestas, para confirmar que un comando se aplicó */
  getCommandResponses?(externalId: string, since?: string): Promise<CommandResponse[]>
}

export interface CommandRequest {
  key: string
  params: Record<string, string | number>
  payload: string
}

export interface CommandResponse {
  id: string
  direction: 'sent' | 'response'
  body: string
  ts: string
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
    /** Cuántos equipos acepta una consulta de estado en lote */
    snapshotBatchSize?: number
    /** El proveedor guarda las respuestas del equipo a los comandos */
    commandResponses?: boolean
  }
  /** Límites conocidos de la API; el Ingestor los usa para su limitador por cuenta */
  limits?: {
    qps?: number
    /** Llamadas diarias por endpoint (clave = ruta) */
    dailyQuota?: Record<string, number>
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
