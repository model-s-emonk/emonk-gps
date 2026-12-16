/**
 * Servidor local: la app + una API que guarda todo en data/local-db.json y habla con la
 * API REAL de los proveedores configurados en .env.local (hoy: 18GPS).
 *
 *   npm run local      →  http://localhost:5173
 *
 * Solo para desarrollo: escucha en 127.0.0.1, sin autenticación real (se elige el usuario
 * en la pantalla de inicio) y con una sola sesión activa a la vez.
 */
import { createServer as createHttpServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { createServer as createViteServer } from 'vite'
import { MockApi, type Store } from '../src/api/mock'
import { SEED_CLIENTS, SEED_USERS } from '../src/api/seed'
import { API_METHODS, ApiError } from '../src/api/types'
import { Gps18Adapter, type Gps18Session } from '../src/core/providers/gps18/adapter'
import type { GpsProviderAdapter } from '../src/core/providers/types'
import { withSnapshotCache } from './cachedAdapter'
import { JsonFile } from './jsonStore'

const PORT = Number(process.env.PORT ?? 5173)
const DB_PATH = process.env.DB_PATH ?? 'data/local-db.json'
const ENV_FILE = process.env.ENV_FILE ?? '.env.local'

try {
  process.loadEnvFile(ENV_FILE)
} catch {
  console.warn(`⚠️  No hay ${ENV_FILE}: todos los proveedores quedan simulados.`)
}

const db = new JsonFile(DB_PATH)

// ---------- Proveedores reales ----------
const real = new Map<string, GpsProviderAdapter>()
if (process.env.GPS18_LOGIN && process.env.GPS18_PASSWORD) {
  const gps18 = new Gps18Adapter({
    baseUrl: process.env.GPS18_BASE_URL || undefined,
    loginName: process.env.GPS18_LOGIN,
    password: process.env.GPS18_PASSWORD,
    apiKey: process.env.GPS18_API_KEY || undefined,
    unitId: process.env.GPS18_UNIT_ID || undefined,
    sessionStore: {
      get: async () => db.data.providerSessions.gps18 as Gps18Session | undefined,
      set: async (s) => {
        db.data.providerSessions.gps18 = s
        db.save()
      },
      clear: async () => {
        delete db.data.providerSessions.gps18
        db.save()
      },
    },
  })
  real.set('gps18', withSnapshotCache(gps18, db))
}

/** Arranca con los clientes y usuarios de la demo pero SIN equipos: se registran los reales */
const localSeed = (): Store => structuredClone({ clients: SEED_CLIENTS, users: SEED_USERS, devices: [], commands: [] })

const api = new MockApi({ backend: db.backend(), seed: localSeed, adapterFor: (id) => real.get(id), latency: false })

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
    return send(res, 200, { ok: true, providers: [...real.keys()], db: DB_PATH })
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
  console.log(`   Base de datos: ${DB_PATH}`)
  console.log(`   Proveedores reales: ${real.size ? [...real.keys()].join(', ') : 'ninguno (revisá .env.local)'}; el resto, simulados\n`)
})
