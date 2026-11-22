import type { IControl } from 'maplibre-gl'

/**
 * The map's "Show my location" button, under the zoom buttons. MapLibre's own GeolocateControl
 * greys itself out for good once location is blocked, with no word why; this one stays
 * clickable so it can say how to allow it.
 */

/** lucide's `locate-fixed`, drawn in the button's text colour. */
const LOCATE_ICON =
  '<svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="2" x2="5" y1="12" y2="12"/><line x1="19" x2="22" y1="12" y2="12"/><line x1="12" x2="12" y1="2" y2="5"/><line x1="12" x2="12" y1="19" y2="22"/><circle cx="12" cy="12" r="7"/><circle cx="12" cy="12" r="3"/></svg>'

export const LOCATE_LABEL = 'Show my location'

export function createLocateControl(onClick: (button: HTMLButtonElement) => void): IControl {
  let container: HTMLDivElement | null = null
  return {
    onAdd() {
      container = document.createElement('div')
      container.className = 'maplibregl-ctrl maplibregl-ctrl-group'
      const button = document.createElement('button')
      button.type = 'button'
      button.className = 'strideplot-locate'
      button.title = LOCATE_LABEL
      button.setAttribute('aria-label', LOCATE_LABEL)
      button.innerHTML = LOCATE_ICON
      button.addEventListener('click', () => onClick(button))
      container.appendChild(button)
      return container
    },
    onRemove() {
      container?.remove()
      container = null
    },
  }
}

/** The blue dot where the runner is. */
export function userDotElement(): HTMLDivElement {
  const dot = document.createElement('div')
  dot.className = 'strideplot-user-dot'
  dot.setAttribute('aria-label', 'Your location')
  return dot
}

export const LOCATION_BLOCKED =
  "Location is blocked for this site. Allow it in your browser's site settings (on a computer, the icon at the left of the address bar), then tap the location button again."

/** What to tell the runner when the browser gives no location. */
export function locateErrorMessage(code: number | 'unsupported'): string {
  if (code === 'unsupported') return "This browser can't share your location."
  if (code === 1) return LOCATION_BLOCKED
  return "Couldn't find your location just now. Check that location services are on, then try again."
}
