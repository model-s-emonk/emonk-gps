import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'
import { api } from '@/api'
import type { User } from '@/core/domain'

interface AuthCtx {
  user: User | null
  ready: boolean
  login(userId: string): Promise<void>
  logout(): Promise<void>
}

const Ctx = createContext<AuthCtx>(null!)

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null)
  const [ready, setReady] = useState(false)
  useEffect(() => {
    api.me().then((u) => {
      setUser(u)
      setReady(true)
    })
  }, [])
  return (
    <Ctx.Provider
      value={{
        user,
        ready,
        login: async (id) => setUser(await api.login(id)),
        logout: async () => {
          await api.logout()
          setUser(null)
        },
      }}
    >
      {children}
    </Ctx.Provider>
  )
}

export const useAuth = () => useContext(Ctx)
