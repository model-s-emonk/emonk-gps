/**
 * Marca blanca: a partir de un único color primario del cliente se genera la paleta
 * `--color-brand-*` que usa Tailwind, más el fondo de la barra lateral.
 */

export const DEFAULT_BRAND = '#0d9488'
const DEFAULT_SIDEBAR = '#0f172a'

type RGB = [number, number, number]

export function hexToRgb(hex: string): RGB | null {
  const m = /^#?([\da-f]{2})([\da-f]{2})([\da-f]{2})$/i.exec(hex.trim())
  return m ? [parseInt(m[1], 16), parseInt(m[2], 16), parseInt(m[3], 16)] : null
}

export function rgbToHex([r, g, b]: RGB): string {
  return '#' + [r, g, b].map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0')).join('')
}

/** Mezcla `a` con `b` en proporción `t` (0 = a, 1 = b) */
function mix(a: RGB, b: RGB, t: number): RGB {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]
}

function luminance([r, g, b]: RGB): number {
  const f = (v: number) => {
    const c = v / 255
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b)
}

/** Contraste WCAG contra blanco */
export function contrastWithWhite(c: RGB): number {
  return 1.05 / (luminance(c) + 0.05)
}

const WHITE: RGB = [255, 255, 255]
const BLACK: RGB = [0, 0, 0]

export function brandPalette(hex: string) {
  let base = hexToRgb(hex) ?? hexToRgb(DEFAULT_BRAND)!
  // Los botones llevan texto blanco: si el color es muy claro (amarillo, celeste...) se
  // oscurece lo justo para que se lea (contraste ≥ 3:1)
  for (let i = 0; i < 10 && contrastWithWhite(base) < 3; i++) base = mix(base, BLACK, 0.12)
  return {
    '--color-brand-50': rgbToHex(mix(base, WHITE, 0.93)),
    '--color-brand-100': rgbToHex(mix(base, WHITE, 0.82)),
    '--color-brand-500': rgbToHex(mix(base, WHITE, 0.15)),
    '--color-brand-600': rgbToHex(base),
    '--color-brand-700': rgbToHex(mix(base, BLACK, 0.2)),
    '--color-brand-900': rgbToHex(mix(base, BLACK, 0.55)),
    // Barra lateral: casi negra con un tinte del color de marca
    '--sidebar-bg': rgbToHex(mix(hexToRgb(DEFAULT_SIDEBAR)!, base, 0.14)),
  }
}

/** Aplica (o quita, con `undefined`) el color de marca en toda la app */
export function applyBrand(hex: string | undefined) {
  const root = document.documentElement.style
  const vars = brandPalette(hex ?? DEFAULT_BRAND)
  for (const [k, v] of Object.entries(vars)) {
    if (hex) root.setProperty(k, v)
    else root.removeProperty(k)
  }
}

/**
 * Sugiere el color principal de un logo: el tono más frecuente entre los píxeles con
 * color (ignora transparentes, blancos, negros y grises).
 */
export async function dominantColor(dataUrl: string): Promise<string | undefined> {
  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const i = new Image()
    i.onload = () => resolve(i)
    i.onerror = reject
    i.src = dataUrl
  })
  const size = 64
  const canvas = document.createElement('canvas')
  canvas.width = size
  canvas.height = size
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!
  ctx.drawImage(img, 0, 0, size, size)
  const { data } = ctx.getImageData(0, 0, size, size)
  const buckets = new Map<number, { n: number; r: number; g: number; b: number }>()
  for (let i = 0; i < data.length; i += 4) {
    const [r, g, b, a] = [data[i], data[i + 1], data[i + 2], data[i + 3]]
    if (a < 128) continue
    const max = Math.max(r, g, b)
    const min = Math.min(r, g, b)
    if (max < 40 || min > 225 || max - min < 40) continue // negro, blanco o gris
    const key = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4)
    const e = buckets.get(key) ?? { n: 0, r: 0, g: 0, b: 0 }
    e.n++
    e.r += r
    e.g += g
    e.b += b
    buckets.set(key, e)
  }
  let best: { n: number; r: number; g: number; b: number } | undefined
  for (const e of buckets.values()) if (!best || e.n > best.n) best = e
  return best ? rgbToHex([best.r / best.n, best.g / best.n, best.b / best.n]) : undefined
}
