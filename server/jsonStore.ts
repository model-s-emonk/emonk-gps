/**
 * Persistencia en un archivo JSON (data/local-db.json, fuera de git). Se usa cuando no hay
 * PostgreSQL configurado en .env.local.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import type { Store, StoreBackend } from '../src/api/mock'
import type { Position, TimeRange } from '../src/core/domain'
import type { Persistence, StoredSnapshot } from './persistence'

interface LocalDb {
  store: Store | null
  session: string | null
  deviceState: Record<string, StoredSnapshot>
  providerSessions: Record<string, unknown>
  positions: Record<string, Position[]>
}

export class JsonFile implements Persistence {
  private db: LocalDb = { store: null, session: null, deviceState: {}, providerSessions: {}, positions: {} }

  constructor(readonly path: string) {
    if (existsSync(path)) {
      try {
        this.db = { ...this.db, ...JSON.parse(readFileSync(path, 'utf8')) }
      } catch (e) {
        console.warn(`⚠️  No pude leer ${path} (${(e as Error).message}); se empieza vacío`)
      }
    }
  }

  get description() {
    return `archivo ${this.path}`
  }

  /** Escritura atómica: archivo temporal + rename, para no corromper el JSON si se corta */
  private save() {
    mkdirSync(dirname(this.path), { recursive: true })
    const tmp = `${this.path}.tmp`
    writeFileSync(tmp, JSON.stringify(this.db, null, 2))
    renameSync(tmp, this.path)
  }

  backend(): StoreBackend {
    return {
      loadStore: () => this.db.store,
      saveStore: (s) => {
        this.db.store = s
        this.save()
      },
      loadSession: () => this.db.session,
      saveSession: (id) => {
        this.db.session = id
        this.save()
      },
    }
  }

  storedStates(providerId: string) {
    return Object.entries(this.db.deviceState)
      .filter(([k]) => k.startsWith(`${providerId}:`))
      .map(([, s]) => s)
  }

  async saveStates(providerId: string, list: StoredSnapshot[] | Omit<StoredSnapshot, 'savedAt'>[]) {
    const savedAt = new Date().toISOString()
    for (const s of list) this.db.deviceState[`${providerId}:${s.deviceId}`] = { ...s, savedAt }
    this.save()
  }

  providerSession<T>(id: string) {
    return {
      get: async () => this.db.providerSessions[id] as T | undefined,
      set: async (s: T) => {
        this.db.providerSessions[id] = s
        this.save()
      },
      clear: async () => {
        delete this.db.providerSessions[id]
        this.save()
      },
    }
  }

  async savePositions(deviceId: string, list: Position[]) {
    const cur = (this.db.positions[deviceId] ??= [])
    const seen = new Set(cur.map((p) => p.ts))
    const fresh = list.filter((p) => !seen.has(p.ts))
    if (!fresh.length) return 0
    cur.push(...fresh)
    cur.sort((a, b) => a.ts.localeCompare(b.ts))
    this.save()
    return fresh.length
  }

  async loadPositions(deviceId: string, range: TimeRange) {
    return (this.db.positions[deviceId] ?? []).filter((p) => p.ts >= range.from && p.ts <= range.to)
  }

  async lastPositionTs(deviceId: string) {
    const cur = this.db.positions[deviceId]
    return cur?.length ? cur[cur.length - 1].ts : null
  }
}
