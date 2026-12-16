import type { ProviderInfo } from '../types'

export const GPS18_INFO: ProviderInfo = {
  id: 'gps18',
  name: '18GPS OpenAPI',
  vendor: '18GPS',
  ingestion: 'poll',
  capabilities: {
    track: true,
    alarms: true,
    mileage: true,
    bms: false,
    geocoding: false,
    deviceListing: true,
    // El historial se pagina de a 1.000 puntos; no hay un rango máximo documentado
    snapshotBatchSize: 2500,
    commandResponses: true,
  },
  // 60 llamadas/min en general; historial (getHistoryMByMUtc*) 30/min
  limits: { qps: 1 },
  credentialFields: [
    { key: 'baseUrl', label: 'URL base' },
    { key: 'loginName', label: 'Usuario (cuenta de empresa)' },
    { key: 'password', label: 'Contraseña', secret: true },
    { key: 'apiKey', label: 'ApiKey (opcional)' },
  ],
  models: ['JT808', 'GT06 / GT03', 'RJMTAG'],
  notes:
    'API REST GET (GetDataService.aspx?method=…) con token "mds" obtenido en loginSystem. Toda la cuenta en una llamada (hasta 2.500 equipos), coordenadas WGS84 pidiendo mapType vacío, tiempos en milisegundos UTC, alarmas con código numérico y comandos con cola si el equipo está desconectado. Ofrece además envío de datos por push.',
  commands: [
    {
      key: 'arm',
      label: 'Activar alarma (armar)',
      description: 'Activa el modo vigilancia del equipo (SAFEON): avisa ante movimiento o vibración.',
      params: [],
      build: () => 'SAFEON',
    },
    {
      key: 'disarm',
      label: 'Desactivar alarma',
      description: 'Desactiva el modo vigilancia del equipo (SAFEOFF).',
      params: [],
      build: () => 'SAFEOFF',
    },
    {
      key: 'version',
      label: 'Consultar versión',
      description: 'Pide al equipo su versión de firmware (GETVERSION). Útil para probar que recibe comandos.',
      params: [],
      build: () => 'GETVERSION',
    },
    {
      key: 'raw',
      label: 'Comando personalizado',
      description: 'Envía texto tal cual al equipo (PASSTHROUGH). La sintaxis depende del modelo: confirmar con el proveedor.',
      dangerous: true,
      params: [{ key: 'content', label: 'Contenido', type: 'text', default: '' }],
      build: (p) => `PASSTHROUGH 0,${p.content}`,
    },
  ],
}
