import type { AlarmType, Page, AlarmEvent, TimeRange } from '../../domain'
import type { GpsProviderAdapter, ProviderInfo } from '../types'
import * as sim from './sim'

/**
 * Envuelve la definición de un proveedor real (comandos, capacidades, modelos) pero
 * entrega datos simulados. Es lo que usa el modo demo para todos los fabricantes.
 */
export function createSimulatedAdapter(info: ProviderInfo): GpsProviderAdapter {
  return {
    info,
    async getSnapshot(externalId) {
      return sim.snapshot(externalId, externalId)
    },
    async getSnapshots(externalIds) {
      return externalIds.map((id) => sim.snapshot(id, id))
    },
    async getTrack(externalId, range: TimeRange) {
      return sim.track(externalId, range)
    },
    async getAlarms(externalId, range, opts?: { type?: AlarmType; page?: number; pageSize?: number }): Promise<Page<AlarmEvent>> {
      let items = sim.alarms(externalId, externalId, range)
      if (opts?.type) items = items.filter((a) => a.type === opts.type)
      const size = opts?.pageSize ?? 50
      const page = opts?.page ?? 1
      return { total: items.length, items: items.slice((page - 1) * size, page * size) }
    },
    async getMileage(externalId, range) {
      return sim.mileage(externalId, range)
    },
    async sendCommand(_externalId, cmd) {
      await new Promise((r) => setTimeout(r, 600))
      return { ok: true, message: `Comando "${cmd.payload}" encolado (simulado)` }
    },
  }
}
