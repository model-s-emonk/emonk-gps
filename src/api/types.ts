import type {
  AlarmEvent,
  Client,
  CommandRecord,
  Device,
  DeviceSnapshot,
  DeviceStatusReport,
  Position,
  TimeRange,
  User,
} from '@/core/domain'
import type { ProviderInfo } from '@/core/providers/types'

export type NewClient = Omit<Client, 'id' | 'createdAt' | 'active'>
export type NewUser = Omit<User, 'id' | 'createdAt' | 'active'>
export type NewDevice = Omit<Device, 'id' | 'createdAt' | 'active' | 'settings'> & { settings?: Partial<Device['settings']> }

export interface ProviderDevice {
  externalId: string
  name?: string
  model?: string
  plate?: string
  connectivity: DeviceSnapshot['connectivity']
}

export interface FleetItem {
  device: Device
  snapshot: DeviceSnapshot
}

/**
 * Contrato entre el frontend y el backend. Cada método corresponde 1:1 a un endpoint REST
 * de API Gateway (ver docs/ARCHITECTURE.md). En el demo lo implementa `MockApi`; en
 * producción `HttpApi` hará fetch con el JWT de Cognito.
 */
export interface ApiClient {
  // Sesión
  listDemoUsers(): Promise<User[]>
  /** Solo demo: nombres de clientes para la pantalla de selección de usuario */
  listDemoClients(): Promise<Pick<Client, "id" | "name">[]>
  login(userId: string): Promise<User>
  logout(): Promise<void>
  me(): Promise<User | null>

  // Clientes (solo admin plataforma)
  listClients(): Promise<Client[]>
  getClient(id: string): Promise<Client>
  createClient(input: NewClient): Promise<Client>
  updateClient(id: string, patch: Partial<Client>): Promise<Client>

  // Usuarios
  listUsers(clientId?: string): Promise<User[]>
  createUser(input: NewUser): Promise<User>
  updateUser(id: string, patch: Partial<User>): Promise<User>

  // Dispositivos
  listDevices(clientId?: string): Promise<Device[]>
  getDevice(id: string): Promise<Device>
  createDevice(input: NewDevice): Promise<Device>
  updateDevice(id: string, patch: Partial<Device>): Promise<Device>
  deleteDevice(id: string): Promise<void>

  // Telemetría
  getFleet(clientId?: string): Promise<FleetItem[]>
  getSnapshot(deviceId: string): Promise<DeviceSnapshot>
  /** Ficha del equipo consultada en vivo al proveedor (sin caché) */
  getDeviceStatus(deviceId: string): Promise<DeviceStatusReport>
  getTrack(deviceId: string, range: TimeRange): Promise<Position[]>
  getMileage(deviceId: string, range: TimeRange): Promise<number>
  getAlarms(range: TimeRange, deviceId?: string): Promise<AlarmEvent[]>

  // Comandos
  listCommands(deviceId: string): Promise<CommandRecord[]>
  sendCommand(deviceId: string, commandKey: string, params: Record<string, string | number>): Promise<CommandRecord>

  // Proveedores
  listProviders(): Promise<ProviderInfo[]>
  /** Equipos de la cuenta del proveedor aún no registrados (vacío si el proveedor es simulado) */
  listProviderDevices(providerId: string): Promise<ProviderDevice[]>

  resetDemo(): Promise<void>
}

export class ApiError extends Error {
  constructor(message: string, readonly status = 400) {
    super(message)
  }
}

/** Métodos que el servidor local expone por RPC (`POST /api/rpc`) */
export const API_METHODS = [
  'listDemoUsers', 'listDemoClients', 'login', 'logout', 'me',
  'listClients', 'getClient', 'createClient', 'updateClient',
  'listUsers', 'createUser', 'updateUser',
  'listDevices', 'getDevice', 'createDevice', 'updateDevice', 'deleteDevice',
  'getFleet', 'getSnapshot', 'getDeviceStatus', 'getTrack', 'getMileage', 'getAlarms',
  'listCommands', 'sendCommand', 'listProviders', 'listProviderDevices', 'resetDemo',
] as const satisfies readonly (keyof ApiClient)[]
