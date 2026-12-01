import { MockApi } from './mock'
import type { ApiClient } from './types'

/** Punto único de acceso al backend. Cambiar por `new HttpApi(import.meta.env.VITE_API_URL)` al conectar AWS. */
export const api: ApiClient = new MockApi()
export * from './types'
