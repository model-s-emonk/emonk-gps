import type { AlarmEvent, Client, CommandRecord, Device, User } from '@/core/domain'
import { createSimulatedAdapter } from '@/core/providers/simulator/adapter'
import { regionForTimezone } from '@/core/providers/simulator/routes'
import { setSimRegion } from '@/core/providers/simulator/sim'
import { PROVIDERS, providerInfo } from '@/core/providers/registry'
import type { GpsProviderAdapter } from '@/core/providers/types'
import { defaultSettingsFor, SEED_CLIENTS, SEED_DEVICES, SEED_USERS } from './seed'
import { ApiError, type ApiClient, type FleetItem, type NewClient, type NewDevice, type NewUser } from './types'

const STORE_KEY = 'emonk-gps-demo-v3'
const SESSION_KEY = 'emonk-gps-session'

interface Store {
  clients: Client[]
  users: User[]
  devices: Device[]
  commands: CommandRecord[]
}

function seedStore(): Store {
  return structuredClone({ clients: SEED_CLIENTS, users: SEED_USERS, devices: SEED_DEVICES, commands: [] })
}

function load(): Store {
  try {
    const raw = localStorage.getItem(STORE_KEY)
    if (raw) return JSON.parse(raw)
  } catch {
    /* almacenamiento no disponible: usar seed en memoria */
  }
  return seedStore()
}

const uid = (prefix: string) => `${prefix}_${Math.random().toString(36).slice(2, 10)}`
const delay = (ms = 120) => new Promise((r) => setTimeout(r, ms + Math.random() * 120))

/**
 * Backend simulado en el navegador. Replica las reglas de autorización multi-tenant que
 * tendrán las Lambdas: un usuario de cliente solo ve y modifica recursos de su cliente.
 */
export class MockApi implements ApiClient {
  private store: Store = load()
  private session: string | null = (() => {
    try {
      return localStorage.getItem(SESSION_KEY)
    } catch {
      return null
    }
  })()
  private adapters = new Map<string, GpsProviderAdapter>(PROVIDERS.map((p) => [p.id, createSimulatedAdapter(p)]))

  private save() {
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify(this.store))
    } catch {
      /* ignorar */
    }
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
    const a = this.adapters.get(d.providerId)
    if (!a) throw new ApiError(`Proveedor ${d.providerId} no configurado`, 500)
    // Solo demo: ubicar la simulación en la ciudad del cliente; camiones troncales van por carretera
    setSimRegion(d.externalId, regionForTimezone(d.settings.timezone), d.tags.includes('Troncal') || d.tags.includes('Logística') ? 'highway' : undefined)
    return a
  }

  // ---- Sesión ----
  async listDemoUsers() {
    await delay(50)
    return this.store.users.filter((u) => u.active)
  }
  async listDemoClients() {
    return this.store.clients.map(({ id, name }) => ({ id, name }))
  }
  async login(userId: string) {
    await delay()
    const u = this.store.users.find((x) => x.id === userId && x.active)
    if (!u) throw new ApiError('Usuario no válido', 401)
    this.session = u.id
    try {
      localStorage.setItem(SESSION_KEY, u.id)
    } catch {
      /* ignorar */
    }
    return u
  }
  async logout() {
    this.session = null
    try {
      localStorage.removeItem(SESSION_KEY)
    } catch {
      /* ignorar */
    }
  }
  async me() {
    return this.store.users.find((x) => x.id === this.session) ?? null
  }

  // ---- Clientes ----
  async listClients() {
    await delay()
    const u = this.currentUser()
    return this.store.clients.filter((c) => u.role === 'platform_admin' || c.id === u.clientId)
  }
  async getClient(id: string) {
    await delay()
    const c = this.store.clients.find((x) => x.id === id)
    if (!c || !this.canAccessClient(c.id)) throw new ApiError('Cliente no encontrado', 404)
    return c
  }
  async createClient(input: NewClient) {
    await delay()
    this.assertAdmin()
    if (!input.name.trim()) throw new ApiError('El nombre es obligatorio')
    const c: Client = { ...input, id: uid('cli'), active: true, createdAt: new Date().toISOString() }
    this.store.clients.push(c)
    this.save()
    return c
  }
  async updateClient(id: string, patch: Partial<Client>) {
    await delay()
    this.assertAdmin()
    const c = await this.getClient(id)
    Object.assign(c, patch, { id: c.id })
    this.save()
    return c
  }

  // ---- Usuarios ----
  async listUsers(clientId?: string) {
    await delay()
    const u = this.currentUser()
    if (u.role === 'client_user') throw new ApiError('Sin permisos', 403)
    const scope = u.role === 'platform_admin' ? clientId : u.clientId
    return this.store.users.filter((x) => (scope === undefined ? true : x.clientId === scope))
  }
  async createUser(input: NewUser) {
    await delay()
    const u = this.currentUser()
    if (u.role === 'client_user') throw new ApiError('Sin permisos', 403)
    if (u.role === 'client_admin' && (input.clientId !== u.clientId || input.role === 'platform_admin'))
      throw new ApiError('Sin permisos', 403)
    if (!input.email.includes('@')) throw new ApiError('Email inválido')
    if (this.store.users.some((x) => x.email.toLowerCase() === input.email.toLowerCase())) throw new ApiError('Ya existe un usuario con ese email')
    const nu: User = { ...input, id: uid('usr'), active: true, createdAt: new Date().toISOString() }
    this.store.users.push(nu)
    this.save()
    return nu
  }
  async updateUser(id: string, patch: Partial<User>) {
    await delay()
    const me = this.currentUser()
    const target = this.store.users.find((x) => x.id === id)
    if (!target || me.role === 'client_user' || !this.canAccessClient(target.clientId)) throw new ApiError('Sin permisos', 403)
    const { id: _i, clientId: _c, ...safe } = patch
    if (me.role !== 'platform_admin') delete safe.role
    Object.assign(target, safe)
    this.save()
    return target
  }

  // ---- Dispositivos ----
  async listDevices(clientId?: string) {
    await delay()
    const u = this.currentUser()
    return this.store.devices.filter((d) => this.canAccessClient(d.clientId) && (u.role !== 'platform_admin' || !clientId || d.clientId === clientId))
  }
  async getDevice(id: string) {
    await delay(40)
    return this.deviceOrThrow(id)
  }
  async createDevice(input: NewDevice) {
    await delay()
    const u = this.currentUser()
    const clientId = u.role === 'platform_admin' ? input.clientId : u.clientId!
    if (!clientId) throw new ApiError('Debe seleccionar un cliente')
    providerInfo(input.providerId)
    if (!/^\d{10,17}$/.test(input.externalId)) throw new ApiError('El IMEI debe tener entre 10 y 17 dígitos')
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
    this.save()
    return d
  }
  async updateDevice(id: string, patch: Partial<Device>) {
    await delay()
    const d = this.deviceOrThrow(id)
    const { id: _i, externalId: _e, providerId: _p, ...safe } = patch
    if (this.currentUser().role !== 'platform_admin') delete safe.clientId
    Object.assign(d, safe)
    this.save()
    return d
  }
  async deleteDevice(id: string) {
    await delay()
    const d = this.deviceOrThrow(id)
    if (this.currentUser().role === 'client_user') throw new ApiError('Sin permisos', 403)
    this.store.devices = this.store.devices.filter((x) => x.id !== d.id)
    this.save()
  }

  // ---- Telemetría ----
  async getFleet(clientId?: string): Promise<FleetItem[]> {
    const devices = await this.listDevices(clientId)
    return Promise.all(
      devices.map(async (device) => ({ device, snapshot: { ...(await this.adapter(device).getSnapshot(device.externalId)), deviceId: device.id } })),
    )
  }
  async getSnapshot(deviceId: string) {
    await delay(40)
    const d = this.deviceOrThrow(deviceId)
    return { ...(await this.adapter(d).getSnapshot(d.externalId)), deviceId }
  }
  async getTrack(deviceId: string, range: { from: string; to: string }) {
    await delay(250)
    const d = this.deviceOrThrow(deviceId)
    const days = (new Date(range.to).getTime() - new Date(range.from).getTime()) / 86400_000
    if (days > 7) throw new ApiError('El rango máximo de consulta es 7 días')
    return this.adapter(d).getTrack(d.externalId, range)
  }
  async getMileage(deviceId: string, range: { from: string; to: string }) {
    const d = this.deviceOrThrow(deviceId)
    return (await this.adapter(d).getMileage?.(d.externalId, range)) ?? 0
  }
  async getAlarms(range: { from: string; to: string }, deviceId?: string): Promise<AlarmEvent[]> {
    await delay(200)
    const devices = deviceId ? [this.deviceOrThrow(deviceId)] : await this.listDevices()
    const all = await Promise.all(
      devices.map(async (d) => (await this.adapter(d).getAlarms(d.externalId, range, { pageSize: 500 })).items.map((a) => ({ ...a, deviceId: d.id }))),
    )
    return all.flat().sort((a, b) => b.ts.localeCompare(a.ts))
  }

  // ---- Comandos ----
  async listCommands(deviceId: string) {
    await delay()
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
    this.save()
    return rec
  }

  async listProviders() {
    await delay(50)
    return PROVIDERS
  }

  async resetDemo() {
    this.store = seedStore()
    this.save()
  }
}
