import type { ProviderInfo } from '../types'

/**
 * Ejemplo de un segundo fabricante con ingesta distinta (socket TCP directo, protocolo GT06).
 * Sirve para demostrar que la plataforma no depende de un proveedor. En producción la ingesta
 * se resuelve con un listener TCP (ECS Fargate + NLB) que publica posiciones en el mismo pipeline.
 */
export const GT06_INFO: ProviderInfo = {
  id: 'gt06',
  name: 'Equipos TCP GT06',
  vendor: 'Genérico (protocolo GT06)',
  ingestion: 'tcp',
  capabilities: {
    track: true,
    alarms: true,
    mileage: true,
    bms: false,
    geocoding: false,
    deviceListing: false,
  },
  credentialFields: [
    { key: 'listenerHost', label: 'Host del listener' },
    { key: 'listenerPort', label: 'Puerto' },
  ],
  models: ['GT06N', 'Mini tracker OBD'],
  notes: 'El equipo se conecta directo a nuestro servidor; los datos se almacenan en la plataforma (no hay API del fabricante que consultar).',
  commands: [
    { key: 'locate', label: 'Solicitar ubicación', description: 'Fuerza un reporte de posición.', params: [], build: () => 'WHERE#' },
    { key: 'reboot', label: 'Reiniciar equipo', description: 'Reinicio remoto.', dangerous: true, params: [], build: () => 'RESET#' },
    {
      key: 'report_interval',
      label: 'Intervalo de reporte',
      description: 'Segundos entre reportes con contacto encendido / apagado.',
      params: [
        { key: 'on', label: 'Con contacto', type: 'number', min: 5, max: 3600, default: 10, unit: 's' },
        { key: 'off', label: 'Sin contacto', type: 'number', min: 60, max: 86400, default: 300, unit: 's' },
      ],
      build: (p) => `TIMER,${p.on},${p.off}#`,
    },
    {
      key: 'immobilize',
      label: 'Corte de motor',
      description: 'Activa/desactiva el relé de corte. Solo se ejecuta a baja velocidad.',
      dangerous: true,
      params: [
        {
          key: 'state',
          label: 'Estado',
          type: 'select',
          options: [
            { value: '1', label: 'Cortar' },
            { value: '0', label: 'Restaurar' },
          ],
          default: '1',
        },
      ],
      build: (p) => `RELAY,${p.state}#`,
    },
    { key: 'raw', label: 'Comando personalizado', description: 'Comando nativo.', dangerous: true, params: [{ key: 'content', label: 'Contenido', type: 'text', default: '' }], build: (p) => String(p.content) },
  ],
}
