import { COUNTRIES, type Client, type CountryCode, type Device, type DeviceSettings, type User } from '@/core/domain'

/**
 * Datos de demostración. Los clientes usan nombres de empresas reales como prospectos para el demo;
 * identificadores fiscales, personas, emails, patentes e IMEI son ficticios.
 */
const created = '2026-03-02T12:00:00.000Z'

export const DEFAULT_SETTINGS: DeviceSettings = {
  speedLimitKmh: 90,
  reportIntervalSec: 30,
  stopThresholdMin: 5,
  timezone: 'America/Santiago',
}

export function defaultSettingsFor(country: CountryCode): DeviceSettings {
  return { ...DEFAULT_SETTINGS, timezone: COUNTRIES[country].timezone }
}

export const SEED_CLIENTS: Client[] = [
  { id: 'cli_kavak', name: 'Kavak México', country: 'MX', taxId: 'KMX160512AB1', contactName: 'Mariana López', contactEmail: 'flotilla@kavak-demo.mx', phone: '+52 55 1234 5678', active: true, createdAt: created },
  { id: 'cli_andreani', name: 'Andreani Argentina', country: 'AR', taxId: '30-12345678-9', contactName: 'Martín Gómez', contactEmail: 'flota@andreani-demo.ar', phone: '+54 11 4321 8765', active: true, createdAt: created },
  { id: 'cli_bluex', name: 'Blue Express Chile', country: 'CL', taxId: '76.543.210-K', contactName: 'Camila Rojas', contactEmail: 'operaciones@bluex-demo.cl', phone: '+56 2 2345 6789', active: true, createdAt: created },
]

export const SEED_USERS: User[] = [
  { id: 'usr_admin', clientId: null, name: 'Admin Emonk', email: 'admin@emonk.cl', role: 'platform_admin', active: true, createdAt: created },
  { id: 'usr_kavak_admin', clientId: 'cli_kavak', name: 'Mariana López', email: 'mariana.lopez@kavak-demo.mx', role: 'client_admin', active: true, createdAt: created },
  { id: 'usr_kavak_op', clientId: 'cli_kavak', name: 'Diego Hernández', email: 'diego.hernandez@kavak-demo.mx', role: 'client_user', active: true, createdAt: created },
  { id: 'usr_andreani_admin', clientId: 'cli_andreani', name: 'Martín Gómez', email: 'martin.gomez@andreani-demo.ar', role: 'client_admin', active: true, createdAt: created },
  { id: 'usr_andreani_op', clientId: 'cli_andreani', name: 'Lucía Fernández', email: 'lucia.fernandez@andreani-demo.ar', role: 'client_user', active: true, createdAt: created },
  { id: 'usr_bluex_admin', clientId: 'cli_bluex', name: 'Camila Rojas', email: 'camila.rojas@bluex-demo.cl', role: 'client_admin', active: true, createdAt: created },
  { id: 'usr_bluex_op', clientId: 'cli_bluex', name: 'Javier Morales', email: 'javier.morales@bluex-demo.cl', role: 'client_user', active: true, createdAt: created },
]

const COUNTRY_OF: Record<string, CountryCode> = { cli_kavak: 'MX', cli_andreani: 'AR', cli_bluex: 'CL' }

function dev(
  id: string,
  clientId: string,
  providerId: string,
  externalId: string,
  model: string,
  tagName: string,
  vehicle: Device['vehicle'],
  tags: string[] = [],
  settings: Partial<DeviceSettings> = {},
): Device {
  return { id, clientId, providerId, externalId, model, tagName, tags, vehicle, settings: { ...defaultSettingsFor(COUNTRY_OF[clientId]), ...settings }, active: true, createdAt: created }
}

const WIRED = 'Cableado 4G (vehicular)'
const PORTABLE = 'Portátil con batería'

export const SEED_DEVICES: Device[] = [
  // ---- Kavak (CDMX): autos financiados, inventario y pruebas de manejo ----
  dev('dev_mx_01', 'cli_kavak', 'corefly', '860000000000101', WIRED, 'PRL-482-A · Cliente Ramírez', { plate: 'PRL-482-A', brand: 'Mazda', model: '3 Sedán', year: 2021, color: 'Rojo', driver: 'Alejandro Ramírez' }, ['Financiado']),
  dev('dev_mx_02', 'cli_kavak', 'itracksense', '862306128000102', 'LT32', 'MTZ-915-C · Cliente Ortega', { plate: 'MTZ-915-C', brand: 'Volkswagen', model: 'Jetta', year: 2020, color: 'Blanco', driver: 'Sofía Ortega' }, ['Financiado']),
  dev('dev_mx_03', 'cli_kavak', 'corefly', '860000000000103', WIRED, 'Inventario Lerma #0457', { plate: 'NHB-207-D', brand: 'Nissan', model: 'Versa', year: 2022, color: 'Gris' }, ['Inventario'], { speedLimitKmh: 80 }),
  dev('dev_mx_04', 'cli_kavak', 'gt06', '359710000000101', 'Mini tracker OBD', 'LKS-330-B · Prueba de manejo', { plate: 'LKS-330-B', brand: 'Kia', model: 'Rio', year: 2023, color: 'Azul' }, ['Prueba de manejo'], { speedLimitKmh: 80 }),
  dev('dev_mx_05', 'cli_kavak', 'corefly', '860000000000105', PORTABLE, 'Traslado #2291 (madrina)', {}, ['Logística'], { speedLimitKmh: 100 }),
  dev('dev_mx_06', 'cli_kavak', 'corefly', '860000000000106', WIRED, 'RFV-618-A · Cliente Salinas', { plate: 'RFV-618-A', brand: 'Chevrolet', model: 'Aveo', year: 2023, color: 'Plata', driver: 'Ricardo Salinas' }, ['Financiado', 'Pago vencido']),
  dev('dev_mx_07', 'cli_kavak', 'gt06', '359710000000102', 'GT06N', 'Inventario Santa Fe #0612', { plate: 'PGT-774-C', brand: 'Toyota', model: 'Corolla', year: 2021, color: 'Negro' }, ['Inventario']),

  // ---- Andreani (AMBA): última milla y troncales ----
  dev('dev_ar_01', 'cli_andreani', 'corefly', '860000000000201', WIRED, 'AF 482 KD', { plate: 'AF 482 KD', brand: 'Mercedes-Benz', model: 'Sprinter', year: 2022, color: 'Blanco', driver: 'Matías Acosta' }, ['Última milla', 'CABA']),
  dev('dev_ar_02', 'cli_andreani', 'itracksense', '862306518000202', 'MT06', 'AE 915 TR', { plate: 'AE 915 TR', brand: 'Iveco', model: 'Daily', year: 2021, color: 'Blanco', driver: 'Florencia Díaz' }, ['Última milla', 'Zona Sur']),
  dev('dev_ar_03', 'cli_andreani', 'corefly', '860000000000203', WIRED, 'AG 107 LM · Troncal', { plate: 'AG 107 LM', brand: 'Scania', model: 'R450', year: 2023, color: 'Rojo', driver: 'Sebastián Romero' }, ['Troncal'], { speedLimitKmh: 90 }),
  dev('dev_ar_04', 'cli_andreani', 'gt06', '359710000000201', 'GT06N', 'AD 330 PQ', { plate: 'AD 330 PQ', brand: 'Renault', model: 'Kangoo', year: 2020, color: 'Blanco', driver: 'Nicolás Pereyra' }, ['Última milla', 'Zona Oeste']),
  dev('dev_ar_05', 'cli_andreani', 'corefly', '860000000000205', PORTABLE, 'Contenedor CD Benavídez 14', {}, ['Carga']),
  dev('dev_ar_06', 'cli_andreani', 'corefly', '860000000000206', WIRED, 'AF 774 WX', { plate: 'AF 774 WX', brand: 'Fiat', model: 'Fiorino', year: 2023, color: 'Blanco' }, ['Última milla', 'Taller']),

  // ---- Blue Express (Santiago): última milla y troncal a Valparaíso ----
  dev('dev_cl_01', 'cli_bluex', 'corefly', '860000000000301', WIRED, 'RTKP-41', { plate: 'RTKP-41', brand: 'Hyundai', model: 'H100', year: 2022, color: 'Blanco', driver: 'Felipe Araya' }, ['Última milla', 'Oriente']),
  dev('dev_cl_02', 'cli_bluex', 'corefly', '860000000000302', WIRED, 'SWGL-18', { plate: 'SWGL-18', brand: 'Peugeot', model: 'Boxer', year: 2023, color: 'Blanco', driver: 'Daniela Fuentes' }, ['Última milla', 'Sur']),
  dev('dev_cl_03', 'cli_bluex', 'corefly', '860000000000303', WIRED, 'PLXR-73 · Troncal V Región', { plate: 'PLXR-73', brand: 'Volvo', model: 'FH 460', year: 2021, color: 'Azul', driver: 'Andrés Vera' }, ['Troncal'], { speedLimitKmh: 100 }),
  dev('dev_cl_04', 'cli_bluex', 'gt06', '359710000000301', 'GT06N', 'TBCD-90', { plate: 'TBCD-90', brand: 'Maxus', model: 'Deliver 9', year: 2024, color: 'Blanco' }, ['Última milla', 'Taller']),
  dev('dev_cl_05', 'cli_bluex', 'itracksense', '862311518000305', 'LT32', 'JKVH-26', { plate: 'JKVH-26', brand: 'Kia', model: 'Frontier', year: 2021, color: 'Blanco', driver: 'Marcela Díaz' }, ['Última milla', 'Poniente']),
  dev('dev_cl_06', 'cli_bluex', 'corefly', '860000000000306', PORTABLE, 'Jaula Hub Pudahuel 3', {}, ['Carga']),
]
