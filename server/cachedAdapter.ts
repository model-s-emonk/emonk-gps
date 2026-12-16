/**
 * Envuelve un adaptador real para respetar los límites del proveedor y no depender de él:
 * - El estado de toda la cuenta se pide como máximo cada `ttlMs` (la UI refresca cada 5 s).
 * - Cada estado recibido se guarda en la base local; si el proveedor falla, se sirve el
 *   último guardado marcado como `stale` (la UI sigue funcionando).
 * Es una versión mínima del Ingestor descrito en docs/ARCHITECTURE.md.
 */
import type { DeviceSnapshot } from '../src/core/domain'
import type { GpsProviderAdapter } from '../src/core/providers/types'
import type { JsonFile } from './jsonStore'

export function withSnapshotCache(adapter: GpsProviderAdapter, db: JsonFile, ttlMs = 15_000): GpsProviderAdapter {
  const providerId = adapter.info.id
  const key = (externalId: string) => `${providerId}:${externalId}`
  let cache: { at: number; list: DeviceSnapshot[] } | undefined
  let inFlight: Promise<DeviceSnapshot[]> | undefined

  const stored = (): DeviceSnapshot[] =>
    Object.entries(db.data.deviceState)
      .filter(([k]) => k.startsWith(`${providerId}:`))
      .map(([, s]) => ({ ...s, extra: { ...s.extra, stale: true, savedAt: s.savedAt } }))

  async function all(): Promise<DeviceSnapshot[]> {
    if (cache && Date.now() - cache.at < ttlMs) return cache.list
    inFlight ??= (async () => {
      try {
        if (!adapter.getSnapshots) throw new Error('El adaptador no soporta estado en lote')
        const list = await adapter.getSnapshots([])
        cache = { at: Date.now(), list }
        const savedAt = new Date().toISOString()
        for (const s of list) db.data.deviceState[key(s.deviceId)] = { ...s, savedAt }
        db.save()
        return list
      } catch (e) {
        console.warn(`⚠️  ${providerId}: ${(e as Error).message}. Se usa el último estado guardado.`)
        const fallback = stored()
        if (!fallback.length) throw e
        return fallback
      } finally {
        inFlight = undefined
      }
    })()
    return inFlight
  }

  return {
    ...adapter,
    info: adapter.info,
    getTrack: adapter.getTrack.bind(adapter),
    getAlarms: adapter.getAlarms.bind(adapter),
    getMileage: adapter.getMileage?.bind(adapter),
    sendCommand: adapter.sendCommand.bind(adapter),
    getCommandResponses: adapter.getCommandResponses?.bind(adapter),
    async getSnapshots(externalIds: string[]) {
      const list = await all()
      if (!externalIds.length) return list
      const wanted = new Set(externalIds)
      return list.filter((s) => wanted.has(s.deviceId))
    },
    async getSnapshot(externalId: string) {
      const s = (await all()).find((x) => x.deviceId === externalId)
      if (!s) throw new Error(`El equipo ${externalId} no aparece en la cuenta de ${adapter.info.vendor}`)
      return s
    },
    async listDevices(page: number, pageSize: number) {
      const list = (await all()) as (DeviceSnapshot & { externalId?: string; name?: string })[]
      const items = list.map((s) => ({ ...s, externalId: s.externalId ?? s.deviceId }))
      return { total: items.length, items: items.slice((page - 1) * pageSize, page * pageSize) }
    },
  }
}
