import { useAuth } from '../auth'
import { UsersPanel } from '../components/UsersPanel'
import { PageHeader } from '../components/ui'

export default function UsersPage() {
  const { user } = useAuth()
  return (
    <>
      <PageHeader title="Usuarios" subtitle="Personas de tu empresa con acceso a la plataforma" />
      <UsersPanel clientId={user!.clientId!} />
    </>
  )
}
