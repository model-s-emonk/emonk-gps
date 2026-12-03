import type { ProviderInfo } from '../types'

export const ITRACKSENSE_INFO: ProviderInfo = {
  id: 'itracksense',
  name: 'iTracksense OpenAPI',
  vendor: 'iTracksense',
  ingestion: 'poll',
  capabilities: {
    track: true,
    alarms: true,
    mileage: true,
    bms: false,
    geocoding: true,
    deviceListing: true,
    // La doc no fija un máximo; se consulta día a día para no topar el límite de 50.000 puntos
    maxTrackRangeDays: 1,
    snapshotBatchSize: 100,
    commandResponses: true,
  },
  // Sin límites documentados: pedir QPS / cuotas al proveedor antes de producción
  limits: {},
  credentialFields: [
    { key: 'baseUrl', label: 'URL base' },
    { key: 'loginName', label: 'Usuario' },
    { key: 'password', label: 'Contraseña', secret: true },
  ],
  models: ['LT32', 'MT06', 'MT200', 'LT01'],
  notes:
    'API REST pull con token de sesión (usuario/contraseña, válido 180 días; cada login emite un token nuevo, por eso se cachea por cuenta). Coordenadas WGS84 y horas UTC nativas. Batería, voltaje, señal y tipo de alarma llegan como texto libre y el adaptador los interpreta.',
  commands: [
    {
      key: 'locate',
      label: 'Consultar estado',
      description: 'Pide al equipo que informe su estado y posición actual.',
      params: [],
      build: () => 'QUERY_STATUS',
    },
    {
      key: 'query_params',
      label: 'Consultar parámetros',
      description: 'Pide al equipo su configuración actual (intervalos, servidor, APN…). La respuesta llega al historial de mensajes.',
      params: [],
      build: () => 'QUERY_PARAMS',
    },
    {
      key: 'engine_cut',
      label: 'Corte de motor',
      description: 'Corta o restaura la alimentación de combustible/encendido. Usar solo con el vehículo detenido.',
      dangerous: true,
      params: [
        {
          key: 'action',
          label: 'Acción',
          type: 'select',
          options: [
            { value: 'cut', label: 'Cortar motor' },
            { value: 'restore', label: 'Restaurar motor' },
          ],
          default: 'cut',
        },
      ],
      build: (p) => (p.action === 'restore' ? 'LockVehicle=false' : 'LockVehicle=true'),
    },
    {
      key: 'raw',
      label: 'Comando personalizado',
      description: 'Envía un comando de texto en el formato nativo del modelo (p.ej. "TIMER,30#"). Confirmar sintaxis por modelo.',
      dangerous: true,
      params: [{ key: 'content', label: 'Contenido', type: 'text', default: '' }],
      build: (p) => String(p.content),
    },
  ],
}
