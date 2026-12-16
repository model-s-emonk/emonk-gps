import type { AlarmEvent, Client, CommandRecord, Device, DeviceSnapshot, DeviceStatusReport, Position, TimeRange, User } from '@/core/domain'
import { createSimulatedAdapter } from '@/core/providers/simulator/adapter'
import { regionForTimezone } from '@/core/providers/simulator/routes'
import { setSimRegion } from '@/core/providers/simulator/sim'
import { PROVIDERS, providerInfo } from '@/core/providers/registry'
import type { GpsProviderAdapter } from '@/core/providers/types'
import { defaultSettingsFor, SEED_CLIENTS, SEED_DEVICES, SEED_USERS } from './seed'
import { ApiError, type ApiClient, type FleetItem, type NewClient, type NewDevice, type NewUser } from './types'

const STORE_KEY = 'emonk-gps-demo-v3'
const SESSION_KEY = 'emonk-gps-session'

export interface Store {
  clients: Client[]
  users: User[]
  devices: Device[]
  commands: CommandRecord[]
}

/** Dónde se guardan los datos: localStorage en la demo, un archivo JSON en el servidor local */
export interface StoreBackend {
  loadStore(): Store | null
  saveStore(s: Store): void | Promise<void>
  loadSession(): string | null
  saveSession(userId: string | null): void | Promise<void>
}

export const localStorageBackend: StoreBackend = {
  loadStore() {
    try {
      const raw = localStorage.getItem(STORE_KEY)
      return raw ? JSON.parse(raw) : null
    } catch {
      return null
    }
  },
  saveStore(s) {
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify(s))
    } catch {
      /* ignorar */
    }
  },
  loadSession() {
    try {
      return localStorage.getItem(SESSION_KEY)
    } catch {
      return null
    }
  },
  saveSession(id) {
    try {
      if (id) localStorage.setItem(SESSION_KEY, id)
      else localStorage.removeItem(SESSION_KEY)
    } catch {
      /* ignorar */
    }
  },
}

export function demoSeed(): Store {
  return structuredClone({ clients: SEED_CLIENTS, users: SEED_USERS, devices: SEED_DEVICES, commands: [] })
}

export interface MockApiOptions {
  backend?: StoreBackend
  /** Datos iniciales cuando el almacenamiento está vacío o se reinicia */
  seed?: () => Store
  /** Adaptador por proveedor; si devuelve undefined se usa el simulado */
  adapterFor?: (providerId: string) => GpsProviderAdapter | undefined
  /** Latencia artificial (solo para que la demo se sienta real) */
  latency?: boolean
  /** Permitir "Restaurar datos de demo" (no en entornos con datos reales) */
  allowReset?: boolean
  /** Historial propio: se guardan las posiciones de los proveedores reales y se leen de acá */
  positions?: {
    save(deviceId: string, list: Position[]): Promise<unknown>
    load(deviceId: string, range: TimeRange): Promise<Position[]>
  }
}

const uid = (prefix: string) => `${prefix}_${Math.random().toString(36).slice(2, 10)}`

/** Snapshot para un equipo registrado que el proveedor no devolvió */
function missingSnapshot(deviceId: string): DeviceSnapshot {
  return { deviceId, connectivity: 'offline', moving: false, lastPosition: null, lastCommunication: null, extra: { error: 'El proveedor no devolvió datos para este equipo' } }
}

/**
 * Backend simulado en el navegador. Replica las reglas de autorización multi-tenant que
 * tendrán las Lambdas: un usuario de cliente solo ve y modifica recursos de su cliente.
 */
export class MockApi implements ApiClient {
  private readonly backend: StoreBackend
  private readonly seed: () => Store
  private store: Store
  private session: string | null
  private readonly simulated = new Map<string, GpsProviderAdapter>(PROVIDERS.map((p) => [p.id, createSimulatedAdapter(p)]))
  private readonly adapterFor?: (providerId: string) => GpsProviderAdapter | undefined
  private readonly latency: boolean
  private readonly allowReset: boolean
  private readonly positions?: MockApiOptions['positions']

  constructor(opts: MockApiOptions = {}) {
    this.backend = opts.backend ?? localStorageBackend
    this.seed = opts.seed ?? demoSeed
    this.store = this.backend.loadStore() ?? this.seed()
    this.session = this.backend.loadSession()
    this.adapterFor = opts.adapterFor
    this.latency = opts.latency ?? true
    this.allowReset = opts.allowReset ?? true
    this.positions = opts.positions
  }

  private delay(ms = 120) {
    return this.latency ? new Promise((r) => setTimeout(r, ms + Math.random() * 120)) : Promise.resolve()
  }

  private async save() {
    await this.backend.saveStore(this.store)
  }

  private currentUser(): User {
    const u = this.store.users.find((x) => x.id === this.session)
    if (!u) throw new ApiError('No autenticado', 401)
    return u
  }

  private assertAdmin() {
    if (this.currentUser().role !== 'platform_admin') throw new ApiError('Sin permisos', 403)
  }

  private canAccessClient(clientId: string | null) {
    const u = this.currentUser()
    return u.role === 'platform_admin' || (clientId !== null && u.clientId === clientId)
  }

  private deviceOrThrow(id: string): Device {
    const d = this.store.devices.find((x) => x.id === id)
    if (!d || !this.canAccessClient(d.clientId)) throw new ApiError('Dispositivo no encontrado', 404)
    return d
  }

  private adapter(d: Device) {
    const real = this.adapterFor?.(d.providerId)
    if (real) return real
    const a = this.simulated.get(d.providerId)
    if (!a) throw new ApiError(`Proveedor ${d.providerId} no configurado`, 500)
    // Solo demo: ubicar la simulación en la ciudad del cliente; camiones troncales van por carretera
    setSimRegion(d.externalId, regionForTimezone(d.settings.timezone), d.tags.includes('Troncal') || d.tags.includes('Logística') ? 'highway' : undefined)
    return a
  }

  // ---- Sesión ----
  async listDemoUsers() {
    await this.delay(50)
    return this.store.users.filter((u) => u.active)
  }
  async listDemoClients() {
    return this.store.clients.map(({ id, name }) => ({ id, name }))
  }
  async login(userId: string) {
    await this.delay()
    const u = this.store.users.find((x) => x.id === userId && x.active)
    if (!u) throw new ApiError('Usuario no válido', 401)
    this.session = u.id
    await this.backend.saveSession(u.id)
    return u
  }
  async logout() {
    this.session = null
    await this.backend.saveSession(null)
  }
  async me() {
    return this.store.users.find((x) => x.id === this.session) ?? null
  }

  // ---- Clientes ----
  async listClients() {
    await this.delay()
    const u = this.currentUser()
    return this.store.clients.filter((c) => u.role === 'platform_admin' || c.id === u.clientId)
  }
  async getClient(id: string) {
    await this.delay()
    const c = this.store.clients.find((x) => x.id === id)
    if (!c || !this.canAccessClient(c.id)) throw new ApiError('Cliente no encontrado', 404)
    return c
  }
  async createClient(input: NewClient) {
    await this.delay()
    this.assertAdmin()
    if (!input.name.trim()) throw new ApiError('El nombre es obligatorio')
    const c: Client = { ...input, id: uid('cli'), active: true, createdAt: new Date().toISOString() }
    this.store.clients.push(c)
    await this.save()
    return c
  }
  async updateClient(id: string, patch: Partial<Client>) {
    await this.delay()
    this.assertAdmin()
    const c = await this.getClient(id)
    Object.assign(c, patch, { id: c.id })
    await this.save()
    return c
  }

  // ---- Usuarios ----
  async listUsers(clientId?: string) {
    await this.delay()
    const u = this.currentUser()
    if (u.role === 'client_user') throw new ApiError('Sin permisos', 403)
    const scope = u.role === 'platform_admin' ? clientId : u.clientId
    return this.store.users.filter((x) => (scope === undefined ? true : x.clientId === scope))
  }
  async createUser(input: NewUser) {
    await this.delay()
    const u = this.currentUser()
    if (u.role === 'client_user') throw new ApiError('Sin permisos', 403)
    if (u.role === 'client_admin' && (input.clientId !== u.clientId || input.role === 'platform_admin'))
      throw new ApiError('Sin permisos', 403)
    if (!input.email.includes('@')) throw new ApiError('Email inválido')
    if (this.store.users.some((x) => x.email.toLowerCase() === input.email.toLowerCase())) throw new ApiError('Ya existe un usuario con ese email')
    const nu: User = { ...input, id: uid('usr'), active: true, createdAt: new Date().toISOString() }
    this.store.users.push(nu)
    await this.save()
    return nu
  }
  async updateUser(id: string, patch: Partial<User>) {
    await this.delay()
    const me = this.currentUser()
    const target = this.store.users.find((x) => x.id === id)
    if (!target || me.role === 'client_user' || !this.canAccessClient(target.clientId)) throw new ApiError('Sin permisos', 403)
    const { id: _i, clientId: _c, ...safe } = patch
    if (me.role !== 'platform_admin') delete safe.role
    Object.assign(target, safe)
    await this.save()
    return target
  }

  // ---- Dispositivos ----
  async listDevices(clientId?: string) {
    await this.delay()
    const u = this.currentUser()
    return this.store.devices.filter((d) => this.canAccessClient(d.clientId) && (u.role !== 'platform_admin' || !clientId || d.clientId === clientId))
  }
  async getDevice(id: string) {
    await this.delay(40)
    return this.deviceOrThrow(id)
  }
  async createDevice(input: NewDevice) {
    await this.delay()
    const u = this.currentUser()
    const clientId = u.role === 'platform_admin' ? input.clientId : u.clientId!
    if (!clientId) throw new ApiError('Debe seleccionar un cliente')
    providerInfo(input.providerId)
    if (!/^[0-9A-Za-z]{6,20}$/.test(input.externalId)) throw new ApiError('El IMEI / n.º de equipo debe tener entre 6 y 20 letras o dígitos')
    if (this.store.devices.some((d) => d.providerId === input.providerId && d.externalId === input.externalId))
      throw new ApiError('Ese equipo ya está registrado en la plataforma')
    if (!input.tagName.trim()) throw new ApiError('El nombre / patente es obligatorio')
    const client = this.store.clients.find((c) => c.id === clientId)
    if (!client) throw new ApiError('Cliente no encontrado', 404)
    const d: Device = {
      ...input,
      clientId,
      settings: { ...defaultSettingsFor(client.country), ...input.settings },
      id: uid('dev'),
      active: true,
      createdAt: new Date().toISOString(),
    }
    this.store.devices.push(d)
    await this.save()
    return d
  }
  async updateDevice(id: string, patch: Partial<Device>) {
    await this.delay()
    const d = this.deviceOrThrow(id)
    const { id: _i, externalId: _e, providerId: _p, ...safe } = patch
    if (this.currentUser().role !== 'platform_admin') delete safe.clientId
    Object.assign(d, safe)
    await this.save()
    return d
  }
  async deleteDevice(id: string) {
    await this.delay()
    const d = this.deviceOrThrow(id)
    if (this.currentUser().role === 'client_user') throw new ApiError('Sin permisos', 403)
    this.store.devices = this.store.devices.filter((x) => x.id !== d.id)
    await this.save()
  }

  // ---- Telemetría ----
  /** Agrupa por proveedor para pedir los estados en lote (una llamada por cuenta cuando se puede) */
  async getFleet(clientId?: string): Promise<FleetItem[]> {
    const devices = await this.listDevices(clientId)
    const groups = new Map<GpsProviderAdapter, Device[]>()
    for (const d of devices) {
      const a = this.adapter(d)
      groups.set(a, [...(groups.get(a) ?? []), d])
    }
    const out = new Map<string, DeviceSnapshot>()
    await Promise.all(
      [...groups].map(async ([a, list]) => {
        if (a.getSnapshots) {
          const snaps = await a.getSnapshots(list.map((d) => d.externalId))
          const byExt = new Map(snaps.map((s) => [s.deviceId, s]))
          for (const d of list) out.set(d.id, { ...(byExt.get(d.externalId) ?? missingSnapshot(d.id)), deviceId: d.id })
        } else {
          await Promise.all(list.map(async (d) => out.set(d.id, { ...(await a.getSnapshot(d.externalId)), deviceId: d.id })))
        }
      }),
    )
    return devices.map((device) => ({ device, snapshot: out.get(device.id) ?? missingSnapshot(device.id) }))
  }

  /** Equipos de la cuenta del proveedor que todavía no están registrados en la plataforma */
  async listProviderDevices(providerId: string) {
    // La cuenta del proveedor puede tener equipos de varios clientes: solo la ve el admin de plataforma
    if (this.currentUser().role !== 'platform_admin') return []
    const a = this.adapterFor?.(providerId)
    if (!a?.listDevices) return []
    const { items } = await a.listDevices(1, 2500)
    const taken = new Set(this.store.devices.filter((d) => d.providerId === providerId).map((d) => d.externalId))
    return items
      .filter((d) => !taken.has(d.externalId))
      .map((d) => ({ externalId: d.externalId, name: d.name, model: (d.extra?.model as string | undefined) ?? undefined, plate: (d.extra?.plate as string | undefined) ?? undefined, connectivity: d.connectivity }))
  }
  async getSnapshot(deviceId: string) {
    await this.delay(40)
    const d = this.deviceOrThrow(deviceId)
    return { ...(await this.adapter(d).getSnapshot(d.externalId)), deviceId }
  }
  /** Ficha en vivo del proveedor; si el adaptador no la ofrece, se arma con el último estado */
  async getDeviceStatus(deviceId: string): Promise<DeviceStatusReport> {
    await this.delay(150)
    const d = this.deviceOrThrow(deviceId)
    const a = this.adapter(d)
    if (a.getDeviceStatus) return { ...(await a.getDeviceStatus(d.externalId)), deviceId }
    const s = await a.getSnapshot(d.externalId)
    const p = s.lastPosition
    return {
      deviceId,
      fetchedAt: new Date().toISOString(),
      source: `${a.info.vendor} · estado más reciente`,
      sections: [
        {
          title: 'Equipo',
          items: [
            { key: 'imei', label: 'IMEI', value: d.externalId, kind: 'mono' },
            { key: 'model', label: 'Modelo', value: d.model || null },
          ],
        },
        {
          title: 'Estado',
          items: [
            { key: 'online', label: 'En línea', value: s.connectivity === 'online', kind: 'bool' },
            { key: 'fix', label: 'Última posición', value: p?.ts ?? null, kind: 'datetime' },
            { key: 'comm', label: 'Última comunicación', value: s.lastCommunication, kind: 'datetime' },
            { key: 'coords', label: 'Coordenadas', value: p ? `${p.lat.toFixed(6)}, ${p.lng.toFixed(6)}` : null, kind: 'mono' },
          ],
        },
      ],
    }
  }
  async getTrack(deviceId: string, range: { from: string; to: string }) {
    await this.delay(250)
    const d = this.deviceOrThrow(deviceId)
    if (new Date(range.to).getTime() < new Date(range.from).getTime()) throw new ApiError('La fecha "Desde" debe ser anterior a "Hasta"')
    const real = this.adapterFor?.(d.providerId)
    if (!real || !this.positions) return this.adapter(d).getTrack(d.externalId, range)
    // Proveedor real: lo nuevo se guarda en nuestra base y se devuelve todo lo guardado
    let providerError: unknown
    const fresh = await real.getTrack(d.externalId, range).catch((e) => ((providerError = e), [] as Position[]))
    if (fresh.length) await this.positions.save(d.id, fresh).catch((e) => console.warn(`No pude guardar posiciones de ${d.id}: ${(e as Error).message}`))
    const stored = await this.positions.load(d.id, range).catch(() => [] as Position[])
    const byTs = new Map<string, Position>()
    for (const p of [...stored, ...fresh]) byTs.set(new Date(p.ts).toISOString(), p)
    const merged = [...byTs.values()].sort((a, b) => a.ts.localeCompare(b.ts))
    if (!merged.length && providerError) throw providerError
    return merged
  }

  /** Solo servidor (no se expone por RPC): equipos de proveedores reales para el Ingestor */
  realDevices(): Device[] {
    return this.store.devices.filter((d) => d.active && this.adapterFor?.(d.providerId))
  }

  /** Solo servidor: trae del proveedor las posiciones nuevas de un equipo y las guarda */
  async ingestTrack(device: Device, range: TimeRange): Promise<number> {
    const real = this.adapterFor?.(device.providerId)
    if (!real || !this.positions) return 0
    const pts = await real.getTrack(device.externalId, range)
    return pts.length ? Number(await this.positions.save(device.id, pts)) : 0
  }

  async getMileage(deviceId: string, range: { from: string; to: string }) {
    const d = this.deviceOrThrow(deviceId)
    return (await this.adapter(d).getMileage?.(d.externalId, range)) ?? 0
  }
  async getAlarms(range: { from: string; to: string }, deviceId?: string): Promise<AlarmEvent[]> {
    await this.delay(200)
    const devices = deviceId ? [this.deviceOrThrow(deviceId)] : await this.listDevices()
    const all = await Promise.all(
      devices.map(async (d) => (await this.adapter(d).getAlarms(d.externalId, range, { pageSize: 500 })).items.map((a) => ({ ...a, deviceId: d.id }))),
    )
    return all.flat().sort((a, b) => b.ts.localeCompare(a.ts))
  }

  // ---- Comandos ----
  async listCommands(deviceId: string) {
    await this.delay()
    this.deviceOrThrow(deviceId)
    return this.store.commands.filter((c) => c.deviceId === deviceId).sort((a, b) => b.createdAt.localeCompare(a.createdAt))
  }
  async sendCommand(deviceId: string, commandKey: string, params: Record<string, string | number>) {
    const u = this.currentUser()
    const d = this.deviceOrThrow(deviceId)
    const def = providerInfo(d.providerId).commands.find((c) => c.key === commandKey)
    if (!def) throw new ApiError('Comando no soportado por este equipo')
    if (def.dangerous && u.role === 'client_user') throw new ApiError('Solo un administrador puede enviar este comando', 403)
    const rec: CommandRecord = {
      id: uid('cmd'),
      deviceId,
      commandKey,
      params,
      rawPayload: def.build(params),
      status: 'queued',
      createdAt: new Date().toISOString(),
      createdBy: u.name,
    }
    try {
      const r = await this.adapter(d).sendCommand(d.externalId, { key: commandKey, params, payload: rec.rawPayload })
      rec.status = r.ok ? 'sent' : 'failed'
      rec.response = r.message
    } catch (e) {
      rec.status = 'failed'
      rec.response = (e as Error).message
    }
    this.store.commands.push(rec)
    await this.save()
    return rec
  }

  async listProviders() {
    await this.delay(50)
    return PROVIDERS
  }

  async resetDemo() {
    if (!this.allowReset) throw new ApiError('Restaurar datos de demo no está disponible en este entorno', 403)
    this.store = this.seed()
    await this.save()
  }
}
