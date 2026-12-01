/** A sampled screen point for AutoJs / jsrunner color helpers. */
export interface GraphicPoint {
  x: number
  y: number
  /** `#RRGGBB` */
  color: string
}

export type GraphicCodeMode = 'findMultiColors' | 'detectsColor' | 'tap'

/** Optional search region in image pixels (inclusive start, exclusive end style unused — all inclusive). */
export interface GraphicRegion {
  x1: number
  y1: number
  x2: number
  y2: number
}

function rgbHex(r: number, g: number, b: number): string {
  return `#${[r, g, b].map((c) => c.toString(16).padStart(2, '0')).join('')}`.toUpperCase()
}

export function colorFromRgba(r: number, g: number, b: number): string {
  return rgbHex(r, g, b)
}

/** Builds AutoJs / jsrunner snippets from the picked points. */
export function buildGraphicCode(mode: GraphicCodeMode, points: GraphicPoint[], region: GraphicRegion | null): string {
  if (points.length === 0) return ''

  if (mode === 'tap') {
    return points.map((p) => `Tap(${p.x}, ${p.y})`).join('\n')
  }

  if (mode === 'detectsColor') {
    return points
      .map((p) => `images.detectsColor(img, "${p.color}", ${p.x}, ${p.y})`)
      .join('\n')
  }

  // findMultiColors: first point is the base color; others are offsets from it
  const [first, ...rest] = points
  const offsets = rest.map((p) => `[${p.x - first.x}, ${p.y - first.y}, "${p.color}"]`).join(', ')
  const offsetArg = rest.length ? `[${offsets}]` : '[]'
  if (region) {
    const { x1, y1, x2, y2 } = region
    return `images.findMultiColors(img, "${first.color}", ${offsetArg}, {\n  region: [${x1}, ${y1}, ${x2 - x1}, ${y2 - y1}]\n})`
  }
  return `images.findMultiColors(img, "${first.color}", ${offsetArg})`
}
