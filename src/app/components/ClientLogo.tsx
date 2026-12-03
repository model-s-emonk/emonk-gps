import { Bell, Cpu, ImagePlus, Map, Trash2, Wand2 } from 'lucide-react'
import { useRef, useState, type CSSProperties } from 'react'
import type { Client, LogoBackground } from '@/core/domain'
import { brandPalette, DEFAULT_BRAND, dominantColor, hexToRgb } from '../lib/theme'

/** Normaliza la marca antes de guardar (descarta un color hex incompleto) */
export function cleanBrand<T extends Brand>(b: T): T {
  return { ...b, brandColor: b.brandColor && hexToRgb(b.brandColor) ? b.brandColor.toLowerCase() : undefined }
}

const MAX_FILE_BYTES = 2 * 1024 * 1024
const MAX_W = 400
const MAX_H = 160

export type Brand = Pick<Client, 'name' | 'logoUrl' | 'brandColor' | 'logoBg'>

/** Logo del cliente o, si no tiene, un monograma con sus iniciales. */
export function ClientLogo({ client, className = 'h-10 w-10' }: { client: Pick<Client, 'name' | 'logoUrl'>; className?: string }) {
  if (client.logoUrl) return <img src={client.logoUrl} alt={client.name} className={`${className} object-contain`} />
  const initials = client.name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join('')
  return (
    <div className={`${className} flex items-center justify-center rounded-lg bg-brand-600 text-sm font-semibold text-white`} aria-label={client.name}>
      {initials}
    </div>
  )
}

const BAND_BG: Record<LogoBackground, string> = {
  light: 'bg-white border-b-[3px] border-brand-600',
  dark: 'bg-black/35 border-b-[3px] border-brand-600',
  brand: 'bg-brand-600',
}

/** Cabecera de la barra lateral con la marca del cliente (se usa en la app y en la vista previa). */
export function SidebarBrand({ client, compact }: { client: Brand; compact?: boolean }) {
  if (client.logoUrl) {
    return (
      <div className={`flex items-center justify-center ${compact ? 'h-14 px-4' : 'h-20 px-6'} ${BAND_BG[client.logoBg ?? 'light']}`}>
        <img src={client.logoUrl} alt={client.name} className={`${compact ? 'max-h-8' : 'max-h-11'} max-w-full object-contain`} />
      </div>
    )
  }
  return (
    <div className={`flex items-center gap-2 ${compact ? 'px-3 py-3' : 'px-5 py-4'}`}>
      <ClientLogo client={client} className="h-8 w-8 shrink-0" />
      <div className="min-w-0">
        <div className="truncate font-semibold text-white">{client.name || 'Tu empresa'}</div>
        <div className="text-[11px] text-slate-400">Gestión de flotas</div>
      </div>
    </div>
  )
}

/**
 * Redimensiona la imagen en el navegador para que el logo pese poco (cabe en localStorage
 * en la demo y baja rápido en producción). Los SVG se guardan tal cual.
 */
export async function fileToLogo(file: File): Promise<string> {
  if (!file.type.startsWith('image/')) throw new Error('El archivo debe ser una imagen (PNG, JPG, SVG o WebP)')
  if (file.size > MAX_FILE_BYTES) throw new Error('El logo no puede superar 2 MB')
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const r = new FileReader()
    r.onload = () => resolve(r.result as string)
    r.onerror = () => reject(new Error('No se pudo leer el archivo'))
    r.readAsDataURL(file)
  })
  if (file.type === 'image/svg+xml') {
    if (file.size > 150 * 1024) throw new Error('El SVG no puede superar 150 KB')
    return dataUrl
  }
  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const i = new Image()
    i.onload = () => resolve(i)
    i.onerror = () => reject(new Error('Imagen inválida'))
    i.src = dataUrl
  })
  const scale = Math.min(1, MAX_W / img.width, MAX_H / img.height)
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(img.width * scale)
  canvas.height = Math.round(img.height * scale)
  canvas.getContext('2d')!.drawImage(img, 0, 0, canvas.width, canvas.height)
  return canvas.toDataURL('image/png')
}

const BG_OPTIONS: { value: LogoBackground; label: string }[] = [
  { value: 'light', label: 'Claro' },
  { value: 'dark', label: 'Oscuro' },
  { value: 'brand', label: 'Color de marca' },
]

/**
 * Editor de marca del cliente: logo, color primario (sugerido desde el logo), fondo del
 * logo y vista previa en vivo del menú tal como lo verán sus usuarios.
 */
export function BrandFields({ value, onChange }: { value: Brand; onChange(patch: Partial<Brand>): void }) {
  const ref = useRef<HTMLInputElement>(null)
  const [error, setError] = useState<string>()
  const [suggested, setSuggested] = useState<string>()
  const color = value.brandColor && hexToRgb(value.brandColor) ? value.brandColor : DEFAULT_BRAND

  return (
    <div className="grid gap-4 sm:grid-cols-[1fr_auto]">
      <div className="space-y-3">
        <div>
          <span className="field-label">Logo de la empresa</span>
          <div className="flex items-center gap-2">
            <button type="button" className="btn-secondary text-xs" onClick={() => ref.current?.click()}>
              <ImagePlus size={14} /> {value.logoUrl ? 'Cambiar logo' : 'Subir logo'}
            </button>
            {value.logoUrl && (
              <button type="button" className="flex items-center gap-1 text-xs text-slate-500 hover:text-red-600" onClick={() => onChange({ logoUrl: undefined })}>
                <Trash2 size={12} /> Quitar
              </button>
            )}
          </div>
          <p className="mt-1 text-xs text-slate-500">PNG, JPG, WebP o SVG, hasta 2 MB. Ideal: horizontal y con fondo transparente.</p>
          {error && <p className="mt-1 text-xs text-red-600">{error}</p>}
        </div>

        <div>
          <span className="field-label">Color primario</span>
          <div className="flex items-center gap-2">
            <input
              type="color"
              value={color}
              onChange={(e) => onChange({ brandColor: e.target.value })}
              className="h-9 w-12 cursor-pointer rounded-md border border-slate-300 bg-white p-0.5"
              aria-label="Color primario"
            />
            <input
              className="input w-28 font-mono uppercase"
              value={value.brandColor ?? ''}
              placeholder={DEFAULT_BRAND}
              maxLength={7}
              onChange={(e) => {
                const v = e.target.value.startsWith('#') ? e.target.value : `#${e.target.value}`
                onChange({ brandColor: v.length > 1 ? v : undefined })
              }}
            />
            {suggested && suggested !== value.brandColor && (
              <button type="button" className="flex items-center gap-1 text-xs text-slate-600 hover:text-slate-900" onClick={() => onChange({ brandColor: suggested })}>
                <Wand2 size={13} /> Usar el del logo
                <span className="h-3.5 w-3.5 rounded-full border border-slate-300" style={{ background: suggested }} />
              </button>
            )}
          </div>
          <p className="mt-1 text-xs text-slate-500">Se usa en botones, menú activo y hovers.</p>
        </div>

        {value.logoUrl && (
          <div>
            <span className="field-label">Fondo del logo</span>
            <div className="inline-flex rounded-lg border border-slate-300 p-0.5">
              {BG_OPTIONS.map((o) => (
                <button
                  key={o.value}
                  type="button"
                  onClick={() => onChange({ logoBg: o.value })}
                  className={`rounded-md px-2.5 py-1 text-xs ${(value.logoBg ?? 'light') === o.value ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-100'}`}
                >
                  {o.label}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>

      <BrandPreview brand={value} />

      <input
        ref={ref}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/svg+xml"
        className="hidden"
        onChange={async (e) => {
          const file = e.target.files?.[0]
          e.target.value = ''
          if (!file) return
          try {
            setError(undefined)
            const logoUrl = await fileToLogo(file)
            const sug = await dominantColor(logoUrl).catch(() => undefined)
            setSuggested(sug)
            // Si todavía no eligieron color, se toma el del logo automáticamente
            onChange({ logoUrl, ...(sug && !value.brandColor ? { brandColor: sug } : {}) })
          } catch (err) {
            setError((err as Error).message)
          }
        }}
      />
    </div>
  )
}

/** Mini barra lateral con la paleta del cliente aplicada solo dentro de este recuadro */
function BrandPreview({ brand }: { brand: Brand }) {
  const vars = brandPalette(brand.brandColor ?? DEFAULT_BRAND) as unknown as CSSProperties
  return (
    <div style={vars} className="w-full sm:w-48">
      <span className="field-label">Vista previa</span>
      <div className="overflow-hidden rounded-lg bg-(--sidebar-bg) text-slate-300 shadow-inner">
        <SidebarBrand client={brand} compact />
        <div className="space-y-1 p-2 text-xs">
          <div className="flex items-center gap-2 rounded-md bg-brand-600 px-2 py-1.5 text-white">
            <Map size={13} /> Mapa en vivo
          </div>
          <div className="flex items-center gap-2 rounded-md bg-brand-600/25 px-2 py-1.5 text-white">
            <Cpu size={13} /> Dispositivos <span className="ml-auto text-[10px] text-slate-400">hover</span>
          </div>
          <div className="flex items-center gap-2 rounded-md px-2 py-1.5">
            <Bell size={13} /> Alarmas
          </div>
          <div className="px-1 pt-1.5">
            <span className="inline-block rounded-md bg-brand-600 px-2 py-1 text-[11px] font-medium text-white">Botón principal</span>
          </div>
        </div>
      </div>
    </div>
  )
}
