/**
 * Persistencia en PostgreSQL para el servidor local.
 *
 * Al arrancar carga clientes, usuarios, dispositivos y comandos en memoria (el servidor local
 * es un único proceso) y cada cambio se escribe a la base dentro de una transacción, fila por
 * fila: solo se insertan/actualizan las filas que cambiaron y se borran las que ya no están.
 * Las lecturas de la UI no consultan la base en cada pedido. En producción (Lambdas) esto se
 * reemplaza por consultas directas.
 */
import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import pg from 'pg'
import type { Client, CommandRecord, Device, DeviceSnapshot, Position, TimeRange, User } from '../../src/core/domain'
import type { Store, StoreBackend } from '../../src/api/mock'
import type { Persistence, StoredSnapshot } from '../persistence'

// Fechas como texto ISO tal cual; los timestamptz se convierten abajo
const iso = (v: unknown) => (v instanceof Date ? v.toISOString() : (v as string))
const opt = <T>(v: T | null): T | undefined => (v === null ? undefined : v)

export function poolFromEnv(env = process.env) {
  return new pg.Pool({
    host: env.DB_HOST,
    port: Number(env.DB_PORT ?? 5432),
    database: env.DB_DATABASE,
    user: env.DB_USERNAME,
    password: env.DB_PASSWORD,
    max: 5,
  })
}

// ---------- Migraciones ----------

const MIGRATIONS_DIR = join(dirname(fileURLToPath(import.meta.url)), 'migrations')

export async function migrate(pool: pg.Pool, log = console.log) {
  await pool.query('CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())')
  const done = new Set((await pool.query('SELECT name FROM schema_migrations')).rows.map((r) => r.name))
  const files = readdirSync(MIGRATIONS_DIR).filter((f) => f.endsWith('.sql')).sort()
  for (const f of files) {
    if (done.has(f)) continue
    const c = await pool.connect()
    try {
      await c.query('BEGIN')
      await c.query(readFileSync(join(MIGRATIONS_DIR, f), 'utf8'))
      await c.query('INSERT INTO schema_migrations (name) VALUES ($1)', [f])
      await c.query('COMMIT')
      log(`   ✓ migración ${f}`)
    } catch (e) {
      await c.query('ROLLBACK')
      throw new Error(`Falló la migración ${f}: ${(e as Error).message}`)
    } finally {
      c.release()
    }
  }
}

/** Crea el administrador de plataforma si no existe ninguno */
export async function ensureAdmin(pool: pg.Pool, admin: { name: string; email: string }, log = console.log) {
  const { rowCount } = await pool.query("SELECT 1 FROM users WHERE role = 'platform_admin' LIMIT 1")
  if (rowCount) return false
  await pool.query("INSERT INTO users (id, client_id, name, email, role) VALUES ('usr_admin', NULL, $1, $2, 'platform_admin')", [admin.name, admin.email])
  log(`   ✓ usuario administrador creado: ${admin.name} <${admin.email}>`)
  return true
}

// ---------- Mapeo filas ↔ entidades ----------

interface TableDef<T> {
  table: string
  columns: string[]
  toRow(x: T): unknown[]
  fromRow(r: any): T
}

const CLIENTS: TableDef<Client> = {
  table: 'clients',
  columns: ['id', 'name', 'country', 'tax_id', 'contact_name', 'contact_email', 'phone', 'logo_url', 'brand_color', 'logo_bg', 'active', 'created_at'],
  toRow: (c) => [c.id, c.name, c.country, c.taxId ?? '', c.contactName ?? '', c.contactEmail ?? '', c.phone ?? null, c.logoUrl ?? null, c.brandColor ?? null, c.logoBg ?? null, c.active, c.createdAt],
  fromRow: (r) => ({
    id: r.id,
    name: r.name,
    country: r.country,
    taxId: r.tax_id,
    contactName: r.contact_name,
    contactEmail: r.contact_email,
    phone: opt(r.phone),
    logoUrl: opt(r.logo_url),
    brandColor: opt(r.brand_color),
    logoBg: opt(r.logo_bg),
    active: r.active,
    createdAt: iso(r.created_at),
  }),
}

const USERS: TableDef<User> = {
  table: 'users',
  columns: ['id', 'client_id', 'name', 'email', 'role', 'active', 'created_at'],
  toRow: (u) => [u.id, u.clientId, u.name, u.email, u.role, u.active, u.createdAt],
  fromRow: (r) => ({ id: r.id, clientId: r.client_id, name: r.name, email: r.email, role: r.role, active: r.active, createdAt: iso(r.created_at) }),
}

const DEVICES: TableDef<Device> = {
  table: 'devices',
  columns: ['id', 'client_id', 'provider_id', 'external_id', 'model', 'tag_name', 'tags', 'vehicle', 'sim_iccid', 'settings', 'active', 'created_at'],
  toRow: (d) => [d.id, d.clientId, d.providerId, d.externalId, d.model ?? '', d.tagName, d.tags ?? [], JSON.stringify(d.vehicle ?? {}), d.simIccid ?? null, JSON.stringify(d.settings), d.active, d.createdAt],
  fromRow: (r) => ({
    id: r.id,
    clientId: r.client_id,
    providerId: r.provider_id,
    externalId: r.external_id,
    model: r.model,
    tagName: r.tag_name,
    tags: r.tags,
    vehicle: r.vehicle,
    simIccid: opt(r.sim_iccid),
    settings: r.settings,
    active: r.active,
    createdAt: iso(r.created_at),
  }),
}

const COMMANDS: TableDef<CommandRecord> = {
  table: 'commands',
  columns: ['id', 'device_id', 'command_key', 'params', 'raw_payload', 'status', 'response', 'created_at', 'created_by'],
  toRow: (c) => [c.id, c.deviceId, c.commandKey, JSON.stringify(c.params ?? {}), c.rawPayload, c.status, c.response ?? null, c.createdAt, c.createdBy],
  fromRow: (r) => ({
    id: r.id,
    deviceId: r.device_id,
    commandKey: r.command_key,
    params: r.params,
    rawPayload: r.raw_payload,
    status: r.status,
    response: opt(r.response),
    createdAt: iso(r.created_at),
    createdBy: r.created_by,
  }),
}

/** Orden de escritura: padres antes que hijos (y al revés para borrar) */
const TABLES = [
  ['clients', CLIENTS],
  ['users', USERS],
  ['devices', DEVICES],
  ['commands', COMMANDS],
] as const satisfies readonly (readonly [keyof Store, TableDef<any>])[]

function upsertSql(def: TableDef<unknown>) {
  const cols = def.columns
  const values = cols.map((_, i) => `$${i + 1}`).join(', ')
  const set = cols.filter((c) => c !== 'id').map((c) => `${c} = EXCLUDED.${c}`).join(', ')
  return `INSERT INTO ${def.table} (${cols.join(', ')}) VALUES (${values}) ON CONFLICT (id) DO UPDATE SET ${set}`
}

// ---------- Persistencia ----------

export class PgPersistence implements Persistence {
  private store!: Store
  private session: string | null = null
  /** Última versión escrita de cada fila, para escribir solo lo que cambió */
  private written = new Map<string, Map<string, string>>()
  private states = new Map<string, StoredSnapshot>()
  private queue: Promise<unknown> = Promise.resolve()

  private constructor(
    private readonly pool: pg.Pool,
    readonly description: string,
  ) {}

  static async open(pool: pg.Pool, label: string) {
    const p = new PgPersistence(pool, label)
    await p.load()
    return p
  }

  private async load() {
    const store = {} as Store
    for (const [key, def] of TABLES) {
      const { rows } = await this.pool.query(`SELECT * FROM ${def.table} ORDER BY created_at`)
      const items = rows.map((r) => def.fromRow(r))
      ;(store as any)[key] = items
      this.written.set(key, new Map(items.map((x: { id: string }) => [x.id, JSON.stringify(x)])))
    }
    this.store = store
    const s = await this.pool.query("SELECT value FROM app_state WHERE key = 'session'")
    this.session = s.rows[0]?.value ?? null
    const st = await this.pool.query('SELECT provider_id, snapshot, saved_at FROM device_state')
    for (const r of st.rows) this.states.set(`${r.provider_id}:${r.snapshot.deviceId}`, { ...r.snapshot, savedAt: iso(r.saved_at) })
  }

  /** Las escrituras se encadenan para que nunca se pisen entre sí */
  private enqueue<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.queue.then(fn, fn)
    this.queue = run.catch(() => undefined)
    return run
  }

  private async writeStore(next: Store) {
    const c = await this.pool.connect()
    const pending = new Map<string, Map<string, string>>()
    try {
      await c.query('BEGIN')
      for (const [key, def] of TABLES) {
        const prev = this.written.get(key) ?? new Map()
        const now = new Map<string, string>()
        const sql = upsertSql(def)
        for (const item of next[key] as { id: string }[]) {
          const json = JSON.stringify(item)
          now.set(item.id, json)
          if (prev.get(item.id) !== json) await c.query(sql, (def as TableDef<unknown>).toRow(item))
        }
        pending.set(key, now)
      }
      for (const [key, def] of [...TABLES].reverse()) {
        const removed = [...(this.written.get(key)?.keys() ?? [])].filter((id) => !pending.get(key)!.has(id))
        if (removed.length) await c.query(`DELETE FROM ${def.table} WHERE id = ANY($1)`, [removed])
      }
      await c.query('COMMIT')
      this.written = pending
    } catch (e) {
      await c.query('ROLLBACK')
      // Volver al último estado confirmado para que la memoria no quede distinta de la base
      await this.load()
      throw new Error(`No se pudo guardar en PostgreSQL: ${(e as Error).message}`)
    } finally {
      c.release()
    }
  }

  backend(): StoreBackend {
    return {
      loadStore: () => this.store,
      saveStore: (s) => this.enqueue(() => this.writeStore(s)),
      loadSession: () => this.session,
      saveSession: (id) => {
        this.session = id
        return this.enqueue(async () => {
          await this.pool.query("INSERT INTO app_state (key, value) VALUES ('session', $1) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value", [JSON.stringify(id)])
        })
      },
    }
  }

  storedStates(providerId: string) {
    return [...this.states.entries()].filter(([k]) => k.startsWith(`${providerId}:`)).map(([, s]) => s)
  }

  async saveStates(providerId: string, list: DeviceSnapshot[]) {
    if (!list.length) return
    const savedAt = new Date().toISOString()
    for (const s of list) this.states.set(`${providerId}:${s.deviceId}`, { ...s, savedAt })
    await this.enqueue(() =>
      this.pool.query(
        `INSERT INTO device_state (provider_id, external_id, snapshot, position_ts, saved_at)
         SELECT $1, x.external_id, x.snapshot, x.position_ts, now()
         FROM unnest($2::text[], $3::jsonb[], $4::timestamptz[]) AS x(external_id, snapshot, position_ts)
         ON CONFLICT (provider_id, external_id) DO UPDATE
           SET snapshot = EXCLUDED.snapshot, position_ts = EXCLUDED.position_ts, saved_at = EXCLUDED.saved_at`,
        [providerId, list.map((s) => s.deviceId), list.map((s) => JSON.stringify(s)), list.map((s) => s.lastPosition?.ts ?? null)],
      ),
    )
  }

  providerSession<T>(id: string) {
    return {
      get: async () => {
        const { rows } = await this.pool.query('SELECT session FROM provider_accounts WHERE id = $1', [id])
        return (rows[0]?.session ?? undefined) as T | undefined
      },
      set: async (s: T) => {
        await this.pool.query(
          `INSERT INTO provider_accounts (id, provider_id, session, updated_at) VALUES ($1, $1, $2, now())
           ON CONFLICT (id) DO UPDATE SET session = EXCLUDED.session, updated_at = now()`,
          [id, JSON.stringify(s)],
        )
      },
      clear: async () => {
        await this.pool.query('UPDATE provider_accounts SET session = NULL, updated_at = now() WHERE id = $1', [id])
      },
    }
  }

  async savePositions(deviceId: string, list: Position[]) {
    let inserted = 0
    for (let i = 0; i < list.length; i += 5000) {
      const chunk = list.slice(i, i + 5000)
      const r = await this.pool.query(
        `INSERT INTO positions (device_id, ts, lat, lng, speed_kmh, heading, altitude, source, extra)
         SELECT $1, * FROM unnest($2::timestamptz[], $3::float8[], $4::float8[], $5::real[], $6::real[], $7::real[], $8::text[], $9::jsonb[])
         ON CONFLICT (device_id, ts) DO NOTHING`,
        [
          deviceId,
          chunk.map((p) => p.ts),
          chunk.map((p) => p.lat),
          chunk.map((p) => p.lng),
          chunk.map((p) => p.speedKmh ?? null),
          chunk.map((p) => p.heading ?? null),
          chunk.map((p) => p.altitude ?? null),
          chunk.map((p) => p.source ?? null),
          chunk.map((p) => JSON.stringify({ acc: p.acc, voltage: p.voltage, batteryPct: p.batteryPct, signal: p.signal })),
        ],
      )
      inserted += r.rowCount ?? 0
    }
    return inserted
  }

  async loadPositions(deviceId: string, range: TimeRange): Promise<Position[]> {
    const { rows } = await this.pool.query(
      'SELECT ts, lat, lng, speed_kmh, heading, altitude, source, extra FROM positions WHERE device_id = $1 AND ts BETWEEN $2 AND $3 ORDER BY ts',
      [deviceId, range.from, range.to],
    )
    return rows.map((r) => ({
      ts: iso(r.ts),
      lat: r.lat,
      lng: r.lng,
      speedKmh: r.speed_kmh ?? 0,
      heading: r.heading ?? 0,
      altitude: opt(r.altitude),
      source: r.source ?? 'unknown',
      acc: r.extra?.acc,
      voltage: r.extra?.voltage,
      batteryPct: r.extra?.batteryPct,
      signal: r.extra?.signal,
    }))
  }

  async lastPositionTs(deviceId: string) {
    const { rows } = await this.pool.query('SELECT max(ts) AS ts FROM positions WHERE device_id = $1', [deviceId])
    return rows[0]?.ts ? iso(rows[0].ts) : null
  }

  async close() {
    await this.queue
    await this.pool.end()
  }
}
