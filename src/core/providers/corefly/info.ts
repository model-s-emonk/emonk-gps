import type { ProviderInfo } from '../types'

export const COREFLY_INFO: ProviderInfo = {
  id: 'corefly',
  name: 'Corefly Open API',
  vendor: '芯跃智联 (Corefly)',
  ingestion: 'poll',
  capabilities: {
    track: true,
    alarms: true,
    mileage: true,
    bms: true,
    geocoding: true,
    deviceListing: true,
    maxTrackRangeDays: 31,
    snapshotBatchSize: 20,
  },
  // Cuota del plan de prueba; QPS y cuotas reales dependen del plan contratado (completar al firmar)
  limits: { dailyQuota: { '/getLocationDesc': 300 } },
  credentialFields: [
    { key: 'baseUrl', label: 'URL base' },
    { key: 'appKey', label: 'AppKey' },
    { key: 'appSecret', label: 'AppSecret', secret: true },
  ],
  models: ['Cableado 4G (vehicular)', 'Portátil con batería', 'Con BMS (baterías de litio)'],
  notes:
    'API REST pull con firma HMAC-SHA256, cuotas diarias y QPS por endpoint. Coordenadas en BD09 y horas en UTC+8: el adaptador las normaliza a WGS84/UTC.',
  commands: [
    {
      key: 'locate',
      label: 'Solicitar ubicación',
      description: 'Pide al equipo que reporte su posición inmediatamente.',
      params: [],
      build: () => 'location#',
    },
    {
      key: 'reboot',
      label: 'Reiniciar equipo',
      description: 'Reinicia el equipo GPS. Se pierde conexión unos segundos.',
      dangerous: true,
      params: [],
      build: () => 'reboot#',
    },
    {
      key: 'report_interval',
      label: 'Intervalo de reporte',
      description: 'Cambia cada cuántos segundos reporta en movimiento. Formato referencial: confirmar con el protocolo del fabricante.',
      params: [{ key: 'seconds', label: 'Segundos', type: 'number', min: 10, max: 3600, default: 30, unit: 's' }],
      build: (p) => `TIMER,${p.seconds}#`,
    },
    {
      key: 'raw',
      label: 'Comando personalizado',
      description: 'Envía un comando en el formato nativo del fabricante.',
      dangerous: true,
      params: [{ key: 'content', label: 'Contenido', type: 'text', default: '' }],
      build: (p) => String(p.content),
    },
  ],
}
