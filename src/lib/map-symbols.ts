import { POI_COLORS } from './mapbox'
import type { RoutePoiType } from './types'

/**
 * POI icons: a coloured disc with a white glyph (a drop for water, WC, a three-lamp signal,
 * a railway cross, zebra stripes for a crossing), so the type reads without the colour.
 * Drawn on a canvas so the map and the legend use the same pictures.
 */
const SIZE = 22
const PIXEL_RATIO = 2

export const POI_TYPES: RoutePoiType[] = ['water', 'restroom', 'traffic_signal', 'railway_crossing', 'crossing']

export function poiImageId(type: RoutePoiType): string {
  return `poi-${type}`
}

export function drawPoiIcon(type: RoutePoiType, pixelRatio = PIXEL_RATIO): HTMLCanvasElement | null {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = SIZE * pixelRatio
  const ctx = canvas.getContext('2d')
  if (!ctx) return null
  ctx.scale(pixelRatio, pixelRatio)
  const c = SIZE / 2

  ctx.beginPath()
  ctx.arc(c, c, c - 1.5, 0, Math.PI * 2)
  ctx.fillStyle = POI_COLORS[type]
  ctx.fill()
  ctx.lineWidth = 2
  ctx.strokeStyle = '#ffffff'
  ctx.stroke()

  ctx.fillStyle = '#ffffff'
  ctx.strokeStyle = '#ffffff'
  ctx.lineCap = 'round'
  switch (type) {
    case 'water':
      ctx.beginPath()
      ctx.moveTo(c, 5)
      ctx.bezierCurveTo(c + 1.5, 8.5, c + 5, 11, c + 5, 13.5)
      ctx.arc(c, 13.5, 5, 0, Math.PI)
      ctx.bezierCurveTo(c - 5, 11, c - 1.5, 8.5, c, 5)
      ctx.fill()
      break
    case 'restroom':
      ctx.font = `bold 8px system-ui, sans-serif`
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.fillText('WC', c, c + 0.5)
      break
    case 'traffic_signal':
      for (const y of [6.5, 11, 15.5]) {
        ctx.beginPath()
        ctx.arc(c, y, 1.8, 0, Math.PI * 2)
        ctx.fill()
      }
      break
    case 'railway_crossing':
      ctx.lineWidth = 2.2
      ctx.beginPath()
      ctx.moveTo(6.5, 6.5)
      ctx.lineTo(SIZE - 6.5, SIZE - 6.5)
      ctx.moveTo(SIZE - 6.5, 6.5)
      ctx.lineTo(6.5, SIZE - 6.5)
      ctx.stroke()
      break
    case 'crossing':
      ctx.lineWidth = 2
      for (const y of [7.5, 11, 14.5]) {
        ctx.beginPath()
        ctx.moveTo(7, y)
        ctx.lineTo(SIZE - 7, y)
        ctx.stroke()
      }
      break
  }
  return canvas
}

/** Adds every POI icon to a map style (again after a style swap). */
export function ensurePoiImages(map: {
  hasImage: (id: string) => boolean
  addImage: (id: string, image: ImageData, options: { pixelRatio: number }) => void
}): void {
  for (const type of POI_TYPES) {
    const id = poiImageId(type)
    if (map.hasImage(id)) continue
    const canvas = drawPoiIcon(type)
    const image = canvas?.getContext('2d')?.getImageData(0, 0, canvas.width, canvas.height)
    if (image) map.addImage(id, image, { pixelRatio: PIXEL_RATIO })
  }
}

/** The icon as a data URL, for the map legend. */
export function poiIconUrl(type: RoutePoiType): string {
  return drawPoiIcon(type)?.toDataURL() ?? ''
}
