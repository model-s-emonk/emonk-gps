import L from 'leaflet'
import { useEffect } from 'react'
import { MapContainer, TileLayer, useMap } from 'react-leaflet'
import type { ReactNode } from 'react'
import { STATUS_STYLE, type DisplayStatus } from './ui'

export const SANTIAGO: [number, number] = [-33.44, -70.65]

export function BaseMap({ children, center = SANTIAGO, zoom = 11, className = 'h-full w-full' }: { children?: ReactNode; center?: [number, number]; zoom?: number; className?: string }) {
  return (
    <MapContainer center={center} zoom={zoom} className={className} zoomControl preferCanvas>
      <TileLayer
        // Demo: teselas públicas de OSM. En producción usar Amazon Location Service (mapas + geocodificación).
        attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
        url="https://tile.openstreetmap.org/{z}/{x}/{y}.png"
      />
      {children}
    </MapContainer>
  )
}

const iconCache = new Map<string, L.DivIcon>()

/** Marcador con flecha orientada según rumbo y etiqueta con el tagName (patente). */
export function vehicleIcon(status: DisplayStatus, heading: number, label: string, selected = false): L.DivIcon {
  const roundedHeading = Math.round(heading / 10) * 10
  const key = `${status}|${roundedHeading}|${label}|${selected}`
  let icon = iconCache.get(key)
  if (icon) return icon
  const color = STATUS_STYLE[status].color
  const arrow = status === 'moving'
  const ring = selected ? `<circle cx="14" cy="14" r="13" fill="none" stroke="#0f172a" stroke-width="2"/>` : ''
  const shape = arrow
    ? `<g transform="rotate(${roundedHeading} 14 14)"><path d="M14 3 L22 23 L14 18 L6 23 Z" fill="${color}" stroke="white" stroke-width="2" stroke-linejoin="round"/></g>`
    : `<circle cx="14" cy="14" r="8" fill="${color}" stroke="white" stroke-width="3"/>`
  icon = L.divIcon({
    className: 'vehicle-marker',
    iconSize: [28, 28],
    iconAnchor: [14, 14],
    html: `<svg width="28" height="28" viewBox="0 0 28 28">${ring}${shape}</svg><div class="label">${escapeHtml(label)}</div>`,
  })
  iconCache.set(key, icon)
  return icon
}

function escapeHtml(s: string) {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)
}

/** `once`: encuadra solo la primera vez que hay puntos (o cuando cambia `fitKey`), no en cada refresco. */
export function FitBounds({ points, padding = 40, once = true, fitKey = '' }: { points: [number, number][]; padding?: number; once?: boolean; fitKey?: string }) {
  const map = useMap()
  const key = once ? `${fitKey}|${points.length > 0}` : points.map((p) => p.join(',')).join('|')
  useEffect(() => {
    if (!points.length) return
    map.invalidateSize()
    if (points.length === 1) map.setView(points[0], 15)
    else map.fitBounds(L.latLngBounds(points), { padding: [padding, padding] })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])
  return null
}

export function FlyTo({ target, zoom = 15 }: { target?: [number, number] | null; zoom?: number }) {
  const map = useMap()
  useEffect(() => {
    if (target) map.flyTo(target, Math.max(map.getZoom(), zoom), { duration: 0.6 })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target?.[0], target?.[1]])
  return null
}

export function InvalidateSize() {
  const map = useMap()
  useEffect(() => {
    const t = setTimeout(() => map.invalidateSize(), 50)
    return () => clearTimeout(t)
  }, [map])
  return null
}
