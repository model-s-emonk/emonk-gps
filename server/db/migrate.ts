/**
 * Crea/actualiza las tablas en PostgreSQL y el usuario administrador (si no existe).
 *   npm run db:migrate
 * Usa DB_HOST, DB_PORT, DB_DATABASE, DB_USERNAME, DB_PASSWORD de .env.local y opcionalmente
 * ADMIN_NAME / ADMIN_EMAIL. No carga datos de ejemplo.
 */
import { ensureAdmin, migrate, poolFromEnv } from './pg'

try {
  process.loadEnvFile(process.env.ENV_FILE ?? '.env.local')
} catch {
  /* variables del entorno */
}
if (!process.env.DB_HOST) {
  console.error('Falta DB_HOST (y DB_DATABASE, DB_USERNAME, DB_PASSWORD) en .env.local')
  process.exit(1)
}

const pool = poolFromEnv()
try {
  console.log(`PostgreSQL ${process.env.DB_HOST}:${process.env.DB_PORT ?? 5432}/${process.env.DB_DATABASE}`)
  await migrate(pool)
  const created = await ensureAdmin(pool, { name: process.env.ADMIN_NAME ?? 'Admin Emonk', email: process.env.ADMIN_EMAIL ?? 'admin@emonk.cl' })
  const { rows } = await pool.query("SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' ORDER BY 1")
  console.log(`   Tablas: ${rows.map((r) => r.table_name).join(', ')}`)
  if (!created) console.log('   El administrador ya existía.')
  console.log('Listo.')
} catch (e) {
  console.error(`✗ ${(e as Error).message}`)
  process.exitCode = 1
} finally {
  await pool.end()
}
