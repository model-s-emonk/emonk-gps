import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'
import { api } from '@/api'
import type { Client, User } from '@/core/domain'
import { applyBrand } from './lib/theme'

interface AuthCtx {
  user: User | null
  /** Empresa del usuario (null para el administrador de la plataforma). Define la marca visible. */
  client: Client | null
  ready: boolean
  login(userId: string): Promise<void>
  logout(): Promise<void>
}

const Ctx = createContext<AuthCtx>(null!)

async function clientOf(u: User | null): Promise<Client | null> {
  if (!u?.clientId) return null
  try {
    return await api.getClient(u.clientId)
  } catch {
    return null
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null)
  const [client, setClient] = useState<Client | null>(null)
  const [ready, setReady] = useState(false)
  useEffect(() => {
    api.me().then(async (u) => {
      setUser(u)
      setClient(await clientOf(u))
      setReady(true)
    })
  }, [])
  useEffect(() => {
    document.title = client ? `${client.name} · Rastreo` : 'Emonk GPS'
    applyBrand(client?.brandColor)
  }, [client])
  return (
    <Ctx.Provider
      value={{
        user,
        client,
        ready,
        login: async (id) => {
          const u = await api.login(id)
          setClient(await clientOf(u))
          setUser(u)
        },
        logout: async () => {
          await api.logout()
          setUser(null)
          setClient(null)
        },
      }}
    >
      {children}
    </Ctx.Provider>
  )
}

export const useAuth = () => useContext(Ctx)
