import { ImagePlus, Trash2 } from 'lucide-react'
import { useRef, useState } from 'react'
import type { Client } from '@/core/domain'

const MAX_FILE_BYTES = 2 * 1024 * 1024
const MAX_W = 400
const MAX_H = 160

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

/** Selector de logo con vista previa, para el alta y la edición de clientes. */
export function LogoInput({ name, value, onChange }: { name: string; value?: string; onChange(v: string | undefined): void }) {
  const ref = useRef<HTMLInputElement>(null)
  const [error, setError] = useState<string>()
  return (
    <div>
      <div className="flex items-center gap-3">
        <div className="flex h-16 w-28 items-center justify-center rounded-lg border border-dashed border-slate-300 bg-white p-1.5">
          {value ? <img src={value} alt="Logo" className="max-h-full max-w-full object-contain" /> : <ClientLogo client={{ name: name || '?' }} className="h-10 w-10" />}
        </div>
        <div className="flex flex-col items-start gap-1">
          <button type="button" className="btn-secondary text-xs" onClick={() => ref.current?.click()}>
            <ImagePlus size={14} /> {value ? 'Cambiar logo' : 'Subir logo'}
          </button>
          {value && (
            <button type="button" className="flex items-center gap-1 text-xs text-slate-500 hover:text-red-600" onClick={() => onChange(undefined)}>
              <Trash2 size={12} /> Quitar
            </button>
          )}
        </div>
      </div>
      <p className="mt-1 text-xs text-slate-500">PNG, JPG, WebP o SVG, hasta 2 MB. Ideal: horizontal con fondo transparente.</p>
      {error && <p className="mt-1 text-xs text-red-600">{error}</p>}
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
            onChange(await fileToLogo(file))
          } catch (err) {
            setError((err as Error).message)
          }
        }}
      />
    </div>
  )
}
