import { PROVIDERS } from '@/core/providers/registry'
import { API_METHODS, ApiError, type ApiClient } from './types'

/**
 * Cliente del servidor local (`npm run local`): cada método del contrato se envía a
 * `POST /api/rpc`. En producción se reemplazará por llamadas REST a API Gateway con JWT.
 */
export function createHttpApi(base = '/api'): ApiClient {
  const call = async (method: string, args: unknown[]) => {
    const res = await fetch(`${base}/rpc`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ method, args }),
    })
    const body = await res.json().catch(() => ({ error: `Error del servidor (HTTP ${res.status})` }))
    if (!res.ok) throw new ApiError(body.error ?? `HTTP ${res.status}`, res.status)
    return body.result
  }
  const api = Object.fromEntries(API_METHODS.map((m) => [m, (...args: unknown[]) => call(m, args)])) as unknown as ApiClient
  // El catálogo de proveedores incluye funciones (`build`) que no viajan por JSON: se usa el local
  api.listProviders = async () => PROVIDERS
  return api
}
