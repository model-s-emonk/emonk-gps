/**
 * Servidor local: la app + una API que guarda todo en PostgreSQL (o en data/local-db.json si
 * no hay base configurada) y habla con la API REAL de los proveedores configurados en
 * .env.local (hoy: 18GPS).
 *
 *   npm run local      →  http://localhost:5173
 *
 * Solo para desarrollo: escucha en 127.0.0.1, sin autenticación real (se elige el usuario
 * en la pantalla de inicio) y con una sola sesión activa a la vez.
 */
import { createServer as createHttpServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { createServer as createViteServer } from 'vite'
import { MockApi, type Store } from '../src/api/mock'
import { API_METHODS, ApiError } from '../src/api/types'
import { Gps18Adapter, type Gps18Session } from '../src/core/providers/gps18/adapter'
import type { GpsProviderAdapter } from '../src/core/providers/types'
import { withSnapshotCache } from './cachedAdapter'
import { ensureAdmin, migrate, PgPersistence, poolFromEnv } from './db/pg'
import { JsonFile } from './jsonStore'
import type { Persistence } from './persistence'

const PORT = Number(process.env.PORT ?? 5173)
const ENV_FILE = process.env.ENV_FILE ?? '.env.local'

try {
  process.loadEnvFile(ENV_FILE)
} catch {
  console.warn(`⚠️  No hay ${ENV_FILE}: todos los proveedores quedan simulados.`)
}

const ADMIN = { name: process.env.ADMIN_NAME ?? 'Admin Emonk', email: process.env.ADMIN_EMAIL ?? 'admin@emonk.cl' }

/** Sin datos de ejemplo: solo el administrador de plataforma */
const emptySeed = (): Store => ({
  clients: [],
  users: [{ id: 'usr_admin', clientId: null, name: ADMIN.name, email: ADMIN.email, role: 'platform_admin', active: true, createdAt: new Date().toISOString() }],
  devices: [],
  commands: [],
})

// ---------- Base de datos ----------
let db: Persistence
if (process.env.DB_HOST) {
  const pool = poolFromEnv()
  const label = `PostgreSQL ${process.env.DB_HOST}:${process.env.DB_PORT ?? 5432}/${process.env.DB_DATABASE}`
  try {
    await migrate(pool)
    await ensureAdmin(pool, ADMIN)
    db = await PgPersistence.open(pool, label)
  } catch (e) {
    console.error(`✗ No pude conectar a ${label}: ${(e as Error).message}`)
    process.exit(1)
  }
} else {
  db = new JsonFile(process.env.DB_PATH ?? 'data/local-db.json')
}

// ---------- Proveedores reales ----------
const real = new Map<string, GpsProviderAdapter>()
if (process.env.GPS18_LOGIN && process.env.GPS18_PASSWORD) {
  const gps18 = new Gps18Adapter({
    baseUrl: process.env.GPS18_BASE_URL || undefined,
    loginName: process.env.GPS18_LOGIN,
    password: process.env.GPS18_PASSWORD,
    apiKey: process.env.GPS18_API_KEY || undefined,
    unitId: process.env.GPS18_UNIT_ID || undefined,
    sessionStore: db.providerSession<Gps18Session>('gps18'),
  })
  real.set('gps18', withSnapshotCache(gps18, db))
}

const api = new MockApi({
  backend: db.backend(),
  seed: emptySeed,
  adapterFor: (id) => real.get(id),
  latency: false,
  allowReset: false,
  positions: { save: (id, list) => db.savePositions(id, list), load: (id, range) => db.loadPositions(id, range) },
})

// ---------- Ingestor de historial ----------
// Cada INGEST_INTERVAL_MIN trae de los proveedores reales las posiciones nuevas de cada equipo
// registrado (desde la última guardada; la primera vez, las últimas INGEST_BACKFILL_HOURS).
const INGEST_MIN = Number(process.env.INGEST_INTERVAL_MIN ?? 5)
const BACKFILL_H = Number(process.env.INGEST_BACKFILL_HOURS ?? 24)
let ingesting = false
async function ingestAll() {
  if (ingesting) return
  ingesting = true
  try {
    for (const d of api.realDevices()) {
      const last = await db.lastPositionTs(d.id)
      const now = Date.now()
      // Nunca más de 7 días por vuelta; 1 s de solape por si llegan puntos con la misma hora
      const from = Math.max(last ? new Date(last).getTime() - 1000 : now - BACKFILL_H * 3600e3, now - 7 * 86400e3)
      try {
        const n = await api.ingestTrack(d, { from: new Date(from).toISOString(), to: new Date(now).toISOString() })
        if (n) console.log(`  📥 ${d.tagName}: ${n} posiciones nuevas guardadas`)
      } catch (e) {
        console.warn(`  ⚠️  Ingestor ${d.tagName}: ${(e as Error).message}`)
      }
    }
  } finally {
    ingesting = false
  }
}
if (real.size && INGEST_MIN > 0) {
  setTimeout(ingestAll, 5_000)
  setInterval(ingestAll, INGEST_MIN * 60_000)
}

// ---------- API RPC ----------
const allowed = new Set<string>(API_METHODS)

async function readJson(req: IncomingMessage): Promise<any> {
  const chunks: Buffer[] = []
  for await (const c of req) chunks.push(c as Buffer)
  const raw = Buffer.concat(chunks).toString('utf8')
  return raw ? JSON.parse(raw) : {}
}

function send(res: ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
  res.end(JSON.stringify(body))
}

async function handleApi(req: IncomingMessage, res: ServerResponse) {
  if (req.url === '/api/health') {
    return send(res, 200, { ok: true, providers: [...real.keys()], db: db.description })
  }
  if (req.url !== '/api/rpc' || req.method !== 'POST') return send(res, 404, { error: 'No encontrado' })
  let method = '?'
  const t0 = Date.now()
  try {
    const body = await readJson(req)
    method = String(body.method)
    if (!allowed.has(method)) return send(res, 400, { error: `Método no permitido: ${method}` })
    const args = Array.isArray(body.args) ? body.args : []
    const result = await (api as any)[method](...args)
    const ms = Date.now() - t0
    if (ms > 300 || !method.startsWith('get')) console.log(`  ${method} ${ms} ms`)
    send(res, 200, { result: result ?? null })
  } catch (e) {
    const err = e as Error & { status?: number; code?: string }
    const status = err instanceof ApiError ? err.status : 502
    console.warn(`  ✗ ${method}: ${err.message}${err.code ? ` [código ${err.code}]` : ''}`)
    send(res, status, { error: err.message })
  }
}

// ---------- App (Vite en modo middleware) ----------
process.env.VITE_API = 'local'
const http = createHttpServer()
const vite = await createViteServer({ server: { middlewareMode: true, hmr: { server: http } }, appType: 'spa' })
http.on('request', (req, res) => {
  if (req.url?.startsWith('/api/')) return void handleApi(req, res)
  vite.middlewares(req, res)
})
http.listen(PORT, '127.0.0.1', () => {
  console.log(`\n🚀 Emonk GPS local en http://localhost:${PORT}`)
  console.log(`   Base de datos: ${db.description}`)
  if (real.size && INGEST_MIN > 0) console.log(`   Historial: se guarda cada ${INGEST_MIN} min (primera vez, últimas ${BACKFILL_H} h)`)
  console.log(`   Proveedores reales: ${real.size ? [...real.keys()].join(', ') : 'ninguno (revisá .env.local)'}; el resto, simulados\n`)
})

// Terminar las escrituras pendientes antes de salir (Ctrl+C)
for (const sig of ['SIGINT', 'SIGTERM'] as const) {
  process.once(sig, async () => {
    await db.close?.().catch(() => undefined)
    process.exit(0)
  })
}
