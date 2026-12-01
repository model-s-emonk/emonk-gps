import { X, Loader2, AlertTriangle } from 'lucide-react'
import type { ReactNode } from 'react'
import type { Connectivity, DeviceSnapshot } from '@/core/domain'
import { CONNECTIVITY_LABELS } from '@/core/domain'

export type DisplayStatus = 'moving' | 'idle' | Connectivity

export function displayStatus(s?: DeviceSnapshot): DisplayStatus {
  if (!s) return 'offline'
  if (s.connectivity !== 'online') return s.connectivity
  return s.moving ? 'moving' : 'idle'
}

export const STATUS_STYLE: Record<DisplayStatus, { label: string; color: string; badge: string }> = {
  moving: { label: 'En movimiento', color: '#16a34a', badge: 'bg-green-100 text-green-800' },
  idle: { label: 'Detenido', color: '#2563eb', badge: 'bg-blue-100 text-blue-800' },
  online: { label: CONNECTIVITY_LABELS.online, color: '#2563eb', badge: 'bg-blue-100 text-blue-800' },
  offline: { label: CONNECTIVITY_LABELS.offline, color: '#64748b', badge: 'bg-slate-200 text-slate-700' },
  sleep: { label: CONNECTIVITY_LABELS.sleep, color: '#d97706', badge: 'bg-amber-100 text-amber-800' },
  off: { label: CONNECTIVITY_LABELS.off, color: '#dc2626', badge: 'bg-red-100 text-red-800' },
}

export function StatusBadge({ status }: { status: DisplayStatus }) {
  const s = STATUS_STYLE[status]
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-xs font-medium ${s.badge}`}>
      <span className="h-1.5 w-1.5 rounded-full" style={{ background: s.color }} />
      {s.label}
    </span>
  )
}

export function PageHeader({ title, subtitle, actions }: { title: string; subtitle?: string; actions?: ReactNode }) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 className="text-2xl font-semibold text-slate-900">{title}</h1>
        {subtitle && <p className="mt-1 text-sm text-slate-500">{subtitle}</p>}
      </div>
      {actions && <div className="flex gap-2">{actions}</div>}
    </div>
  )
}

export function Modal({ title, onClose, children, wide }: { title: string; onClose(): void; children: ReactNode; wide?: boolean }) {
  return (
    <div className="fixed inset-0 z-[2000] flex items-start justify-center overflow-y-auto bg-slate-900/40 p-4 pt-16" onMouseDown={onClose}>
      <div className={`card w-full ${wide ? 'max-w-2xl' : 'max-w-lg'} p-6`} onMouseDown={(e) => e.stopPropagation()}>
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-lg font-semibold">{title}</h2>
          <button onClick={onClose} className="rounded p-1 text-slate-400 hover:bg-slate-100" aria-label="Cerrar">
            <X size={18} />
          </button>
        </div>
        {children}
      </div>
    </div>
  )
}

export function Loading({ label = 'Cargando…' }: { label?: string }) {
  return (
    <div className="flex items-center gap-2 p-6 text-sm text-slate-500">
      <Loader2 className="animate-spin" size={16} /> {label}
    </div>
  )
}

export function ErrorBox({ error }: { error?: Error | string }) {
  if (!error) return null
  return (
    <div className="flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
      <AlertTriangle size={16} /> {typeof error === 'string' ? error : error.message}
    </div>
  )
}

export function Field({ label, children, className = '' }: { label: string; children: ReactNode; className?: string }) {
  return (
    <label className={`block ${className}`}>
      <span className="field-label">{label}</span>
      {children}
    </label>
  )
}

export function Stat({ label, value, icon }: { label: string; value: ReactNode; icon?: ReactNode }) {
  return (
    <div className="card flex items-center gap-3 p-4">
      {icon && <div className="rounded-lg bg-brand-50 p-2 text-brand-700">{icon}</div>}
      <div>
        <div className="text-xs text-slate-500">{label}</div>
        <div className="text-lg font-semibold text-slate-900">{value}</div>
      </div>
    </div>
  )
}
