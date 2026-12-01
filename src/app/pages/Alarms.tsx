import { useState } from 'react'
import { api } from '@/api'
import { ALARM_LABELS, type AlarmType } from '@/core/domain'
import { ErrorBox, Loading, PageHeader } from '../components/ui'
import { useAsync } from '../lib/useAsync'
import { AlarmTable } from './device/AlarmList'

export default function AlarmsPage() {
  const [days, setDays] = useState(1)
  const [type, setType] = useState<AlarmType | ''>('')
  const devices = useAsync(() => api.listDevices(), [])
  const alarms = useAsync(() => api.getAlarms({ from: new Date(Date.now() - days * 86400_000).toISOString(), to: new Date().toISOString() }), [days])
  const rows = (alarms.data ?? []).filter((a) => !type || a.type === type)
  const counts = (alarms.data ?? []).reduce<Record<string, number>>((acc, a) => ((acc[a.type] = (acc[a.type] ?? 0) + 1), acc), {})

  return (
    <>
      <PageHeader title="Alarmas" subtitle="Eventos reportados por los equipos de la flota" />
      <div className="card mb-4 flex flex-wrap items-end gap-3 p-4">
        <label>
          <span className="field-label">Período</span>
          <select className="input" value={days} onChange={(e) => setDays(Number(e.target.value))}>
            <option value={1}>Últimas 24 h</option>
            <option value={3}>Últimos 3 días</option>
            <option value={7}>Últimos 7 días</option>
          </select>
        </label>
        <label>
          <span className="field-label">Tipo</span>
          <select className="input" value={type} onChange={(e) => setType(e.target.value as AlarmType | '')}>
            <option value="">Todas ({alarms.data?.length ?? 0})</option>
            {(Object.keys(ALARM_LABELS) as AlarmType[])
              .filter((t) => counts[t])
              .map((t) => (
                <option key={t} value={t}>
                  {ALARM_LABELS[t]} ({counts[t]})
                </option>
              ))}
          </select>
        </label>
      </div>
      <div className="card overflow-hidden">
        <ErrorBox error={alarms.error} />
        {alarms.loading ? <Loading /> : <AlarmTable alarms={rows} deviceName={(id) => devices.data?.find((d) => d.id === id)?.tagName ?? id} />}
      </div>
    </>
  )
}
