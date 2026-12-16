import { createHttpApi } from './http'
import { MockApi } from './mock'
import type { ApiClient } from './types'

/**
 * Punto único de acceso al backend.
 * - Demo (GitHub Pages / `npm run dev`): todo simulado en el navegador.
 * - Local (`npm run local`): servidor con base JSON y proveedores reales.
 */
export const isLocalServer = import.meta.env.VITE_API === 'local'
export const api: ApiClient = isLocalServer ? createHttpApi() : new MockApi()
export * from './types'
