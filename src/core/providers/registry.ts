import { COREFLY_INFO } from './corefly/info'
import { GPS18_INFO } from './gps18/info'
import { GT06_INFO } from './gt06/info'
import { ITRACKSENSE_INFO } from './itracksense/info'
import type { ProviderInfo } from './types'

/** Catálogo de fabricantes soportados. Agregar uno nuevo = agregar su ProviderInfo + adaptador. */
export const PROVIDERS: ProviderInfo[] = [COREFLY_INFO, ITRACKSENSE_INFO, GPS18_INFO, GT06_INFO]

export function providerInfo(id: string): ProviderInfo {
  const p = PROVIDERS.find((x) => x.id === id)
  if (!p) throw new Error(`Proveedor desconocido: ${id}`)
  return p
}
