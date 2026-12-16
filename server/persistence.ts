import type { DeviceSnapshot, Position, TimeRange } from '../src/core/domain'
import type { StoreBackend } from '../src/api/mock'

export type StoredSnapshot = DeviceSnapshot & { savedAt: string }

export interface ProviderSessionStore<T = unknown> {
  get(): Promise<T | undefined>
  set(s: T): Promise<void>
  clear(): Promise<void>
}

/** Lo que el servidor local necesita guardar. Implementaciones: PostgreSQL y archivo JSON. */
export interface Persistence {
  readonly description: string
  /** Clientes, usuarios, dispositivos, comandos y sesión de la app */
  backend(): StoreBackend
  /** Último estado guardado de los equipos de un proveedor (respaldo si el proveedor falla) */
  storedStates(providerId: string): StoredSnapshot[]
  saveStates(providerId: string, list: DeviceSnapshot[]): Promise<void>
  /** Token de sesión con un proveedor, para no re-loguear en cada reinicio */
  providerSession<T>(accountId: string): ProviderSessionStore<T>
  /** Historial de posiciones propio (no depender del proveedor). Devuelve cuántas eran nuevas */
  savePositions(deviceId: string, list: Position[]): Promise<number>
  loadPositions(deviceId: string, range: TimeRange): Promise<Position[]>
  /** Fecha de la última posición guardada del equipo (cursor del Ingestor) */
  lastPositionTs(deviceId: string): Promise<string | null>
  close?(): Promise<void>
}
