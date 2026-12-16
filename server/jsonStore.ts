/**
 * Base de datos local en un archivo JSON (data/local-db.json, fuera de git).
 * Reemplaza a localStorage cuando la app corre con el servidor local; en producción este
 * papel lo cumple DynamoDB (ver docs/ARCHITECTURE.md → Modelo de datos).
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import type { DeviceSnapshot } from '../src/core/domain'
import type { Store, StoreBackend } from '../src/api/mock'

export interface LocalDb {
  store: Store | null
  session: string | null
  /** Último estado recibido de cada proveedor (clave `providerId:externalId`) */
  deviceState: Record<string, DeviceSnapshot & { savedAt: string }>
  /** Tokens de sesión con los proveedores, para no re-loguear en cada reinicio */
  providerSessions: Record<string, unknown>
}

export class JsonFile {
  private db: LocalDb

  constructor(readonly path: string) {
    this.db = { store: null, session: null, deviceState: {}, providerSessions: {} }
    if (existsSync(path)) {
      try {
        this.db = { ...this.db, ...JSON.parse(readFileSync(path, 'utf8')) }
      } catch (e) {
        console.warn(`⚠️  No pude leer ${path} (${(e as Error).message}); se empieza vacío`)
      }
    }
  }

  get data() {
    return this.db
  }

  /** Escritura atómica: archivo temporal + rename, para no corromper el JSON si se corta */
  save() {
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
}
