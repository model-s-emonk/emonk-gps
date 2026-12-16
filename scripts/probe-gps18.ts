/**
 * Prueba de conexión contra la API real de 18GPS. SOLO LECTURA: no envía comandos.
 *
 * Uso:
 *   1. Crear `.env.local` en la raíz (no se sube a git) con:
 *        GPS18_LOGIN=usuario
 *        GPS18_PASSWORD=contraseña
 *        # opcionales
 *        GPS18_API_KEY=
 *        GPS18_BASE_URL=https://openapi.18gps.net
 *        GPS18_UNIT_ID=        (subcuenta a leer; por defecto la de la cuenta)
 *        GPS18_IMEI=           (equipo para historial y alarmas; por defecto el primero con posición)
 *   2. npm run probe:gps18
 *
 * Imprime un resumen y guarda el detalle en probe-output/ (también fuera de git).
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { Gps18Adapter, Gps18ApiError } from '../src/core/providers/gps18/adapter'

try {
  process.loadEnvFile('.env.local')
} catch {
  console.error('No encontré .env.local en la raíz del proyecto.')
  process.exit(1)
}

const env = process.env
if (!env.GPS18_LOGIN || !env.GPS18_PASSWORD) {
  console.error('Faltan GPS18_LOGIN y/o GPS18_PASSWORD en .env.local')
  process.exit(1)
}

const api = new Gps18Adapter({
  baseUrl: env.GPS18_BASE_URL || undefined,
  loginName: env.GPS18_LOGIN,
  password: env.GPS18_PASSWORD,
  apiKey: env.GPS18_API_KEY || undefined,
  unitId: env.GPS18_UNIT_ID || undefined,
})

const report: Record<string, unknown> = { at: new Date().toISOString() }
const ago = (iso?: string | null) => {
  if (!iso) return '—'
  const min = Math.round((Date.now() - new Date(iso).getTime()) / 60_000)
  return min < 60 ? `hace ${min} min` : min < 2880 ? `hace ${Math.round(min / 60)} h` : `hace ${Math.round(min / 1440)} d`
}

async function step<T>(title: string, fn: () => Promise<T>): Promise<T | undefined> {
  process.stdout.write(`\n▶ ${title}… `)
  const t0 = Date.now()
  try {
    const r = await fn()
    console.log(`OK (${Date.now() - t0} ms)`)
    return r
  } catch (e) {
    const err = e as Gps18ApiError
    console.log(`FALLÓ: ${err.message}${err.code ? ` [código ${err.code}]` : ''}`)
    ;(report.errors ??= [] as unknown[]) && (report.errors as unknown[]).push({ step: title, code: err.code, message: err.message })
    return undefined
  }
}

const session = await step('Login', () => api.login())
if (!session) process.exit(1)
console.log(`  Cuenta (unidad) ID: ${session.accountId}`)

const units = await step('Subcuentas (unidades)', () => api.listUnits())
if (units) {
  report.units = units
  console.log(units.length ? units.map((u) => `  · ${u.name} — ${u.deviceCount} equipos (id ${u.id})`).join('\n') : '  (sin subcuentas)')
}

const devices = await step('Equipos con su último estado', () => api.listAll())
if (devices) {
  report.devices = devices
  const by = (k: string) => devices.filter((d) => d.connectivity === k).length
  console.log(`  Total: ${devices.length} · en línea ${by('online')} · desconectados ${by('offline')} · sin activar ${by('off')} · en movimiento ${devices.filter((d) => d.moving).length}`)
  console.table(
    devices.slice(0, 15).map((d) => ({
      IMEI: d.externalId,
      nombre: d.name,
      patente: (d.extra as any)?.plate ?? '',
      modelo: (d.extra as any)?.model ?? '',
      estado: d.connectivity + (d.moving ? ' (mov.)' : ''),
      posición: ago(d.lastPosition?.ts),
      'km/h': d.lastPosition?.speedKmh ?? '',
      voltaje: d.externalVoltage ?? '',
      fuente: d.lastPosition?.source ?? '',
    })),
  )
}

const target = devices?.find((d) => d.externalId === env.GPS18_IMEI) ?? devices?.find((d) => d.lastPosition && d.connectivity === 'online') ?? devices?.find((d) => d.lastPosition)
if (!target) {
  console.log('\nNo hay equipos con posición para seguir probando.')
} else {
  const p = target.lastPosition!
  console.log(`\nEquipo de prueba: ${target.name ?? ''} (${target.externalId})`)
  console.log(`  Última posición ${p.lat}, ${p.lng} — ${ago(p.ts)}`)
  console.log(`  ¿Está donde debería? Abrí: https://www.openstreetmap.org/?mlat=${p.lat}&mlon=${p.lng}#map=17/${p.lat}/${p.lng}`)
  console.log('  (Si aparece desplazado unos cientos de metros, las coordenadas no vienen en WGS84.)')

  const to = new Date()
  const from = new Date(to.getTime() - 24 * 3600_000)
  const points = await step('Historial últimas 24 h', () => api.getTrackPoints(target.externalId, { from: from.toISOString(), to: to.toISOString() }))
  if (points) {
    report.trackSample = points.slice(0, 20)
    console.log(`  ${points.length} puntos`)
    if (points.length) {
      const first = points[0]
      const last = points[points.length - 1]
      console.log(`  Primero: ${new Date(first.ts).toISOString()} · Último: ${new Date(last.ts).toISOString()} (${ago(new Date(last.ts).toISOString())})`)
      const sources = points.reduce<Record<string, number>>((acc, x) => ((acc[x.values.locationType ?? '—'] = (acc[x.values.locationType ?? '—'] ?? 0) + 1), acc), {})
      console.log(`  Tipo de posición: ${JSON.stringify(sources)}`)
      console.log(`  Ejemplo de campos: ${JSON.stringify({ ...first.bools, ...first.values })}`)
    }
  }

  const alarms = await step('Alarmas del equipo últimas 24 h', () => api.getAlarms(target.externalId, { from: from.toISOString(), to: to.toISOString() }, { pageSize: 500 }))
  if (alarms) {
    report.alarms = alarms.items
    console.log(`  ${alarms.total} alarmas`)
    for (const a of alarms.items.slice(0, 5)) console.log(`  · ${a.ts} ${a.detail} (${a.type})`)
  }

  const cmds = await step('Historial de comandos (solo lectura)', () => api.getCommandResponses(target.externalId))
  if (cmds) {
    report.commands = cmds
    console.log(`  ${cmds.length} registros`)
  }
}

const live = await step('Alarmas recientes de toda la cuenta (últimas 24 h)', () => api.pollAlarms(Date.now() - 24 * 3600_000))
if (live) {
  report.liveAlarms = live.items
  console.log(`  ${live.items.length} alarmas · cursor ${new Date(live.cursor).toISOString()}`)
}

mkdirSync('probe-output', { recursive: true })
const file = `probe-output/gps18-${new Date().toISOString().replace(/[:.]/g, '-')}.json`
writeFileSync(file, JSON.stringify(report, null, 2))
console.log(`\nDetalle guardado en ${file} (no se sube a git).`)
