/*
 * The viewer's own icon set: 20-unit grid, 1.6 stroke, round joins, drawn in
 * the current text colour. Paths only, no fills unless noted.
 */
const PATHS = {
  // Kinds
  continents:
    'M10 2.5a7.5 7.5 0 1 0 0 15a7.5 7.5 0 1 0 0-15M4.2 7.5c2 .2 2.8 1.6 2.4 3.2s1 2.6 2.2 2.2M11.5 3.2c-.6 1.6.4 2.6 1.8 2.6s2.6 1.2 2 2.8c-.4 1.2.6 2.2 2 2',
  monsoon: 'M5.5 11.5a3.5 3.5 0 0 1 .6-6.9a4.5 4.5 0 0 1 8.6 1.2a2.9 2.9 0 0 1-.2 5.7zM7 14l-1 2.5M10.5 14l-1 2.5M14 14l-1 2.5',
  steppe:
    'M2.5 15.5h15M5 15.5c0-2 .6-4 2-5M8 15.5c0-2.6 1-4.6 3-6M12 15.5c.2-2 1.2-3.4 3-4.4M14.5 3.5v5M12.3 4.8l4.4 2.4M16.7 4.8l-4.4 2.4',
  islands: 'M2.5 13c1.5-1 3-1 4.5 0s3 1 4.5 0s3-1 4.5 0M2.5 16.5c1.5-1 3-1 4.5 0s3 1 4.5 0s3-1 4.5 0M6 10.5c.6-2.6 2.4-4 4.5-4s3.6 1.4 4 4',
  alien:
    'M10 17.5c0-5 0-8 3.5-11.5M10 12c-2.5 0-5-1.5-5.5-5.5c3 0 5.5 1.5 5.5 5.5M13.5 6c.5 2.5 2.5 3.5 4 3.5c0-2-1.5-4-4-3.5M13.5 6c-.5-1.5-.3-2.7.5-3.5',
  desert:
    'M2.5 15.5c2.5-3 5-4.5 7.5-4.5s5 1.5 7.5 4.5M7 11.8c1.5-2.2 3.5-3.4 5.5-3.4M14.5 2.5v1.6M18 6h-1.6M11 6h1.6M16.5 3.6l-1.1 1.1M12.5 3.6l1.1 1.1M14.5 7.2a1.2 1.2 0 1 0 0-2.4a1.2 1.2 0 1 0 0 2.4',
  ice: 'M10 2.5v15M3.5 6.2l13 7.6M16.5 6.2l-13 7.6M8 3.8l2 1.7l2-1.7M8 16.2l2-1.7l2 1.7M3.4 9l2.4.6l-.6 2.4M16.6 9l-2.4.6l.6 2.4',
  dark: 'M15.5 12.5a6.5 6.5 0 1 1-6-9.6a5 5 0 0 0 6 9.6M14 3.5l.4 1.2l1.2.4l-1.2.4l-.4 1.2l-.4-1.2l-1.2-.4l1.2-.4z',
  giant: 'M10 3.5a6.5 6.5 0 1 0 0 13a6.5 6.5 0 1 0 0-13M3.8 8h12.4M3.6 11h12.8M5.5 14h9M11.5 12.6a1.2.7 0 1 0 2.4 0a1.2.7 0 1 0-2.4 0',
  'ice-giant': 'M10 3.5a6.5 6.5 0 1 0 0 13a6.5 6.5 0 1 0 0-13M1.8 12.8c2.4 1.4 6 1.8 9.6 1s6-2.4 6.8-4.2M7.5 8.5h5',
  'hot-giant':
    'M10 4.5a6 6 0 1 0 0 12a6 6 0 1 0 0-12M4.5 9h11M4.5 12h11M10 1.5c1.2 1 1.2 2 0 3M14.5 2.5c.8.8.8 1.6 0 2.4M5.5 2.5c.8.8.8 1.6 0 2.4',
  // Sections
  world:
    'M10 2.5a7.5 7.5 0 1 0 0 15a7.5 7.5 0 1 0 0-15M2.5 10h15M10 2.5c2.2 2.2 3 4.7 3 7.5s-.8 5.3-3 7.5M10 2.5c-2.2 2.2-3 4.7-3 7.5s.8 5.3 3 7.5',
  moons:
    'M8 4.5a5.5 5.5 0 1 0 0 11a5.5 5.5 0 1 0 0-11M1.5 13c3.5 1.8 9.5.6 13.8-3c2.5-2 3.4-4 2.2-4.7c-.8-.4-2.4 0-4.3 1M16.5 15.5a1.5 1.5 0 1 0 0-.01',
  light:
    'M10 6.5a3.5 3.5 0 1 0 0 7a3.5 3.5 0 1 0 0-7M10 2v1.6M10 16.4V18M2 10h1.6M16.4 10H18M4.3 4.3l1.2 1.2M14.5 14.5l1.2 1.2M4.3 15.7l1.2-1.2M14.5 5.5l1.2-1.2',
  parameters: 'M5 3v14M10 3v14M15 3v14M3.4 7h3.2M8.4 12.5h3.2M13.4 9h3.2',
  share: 'M14.5 6.5a2 2 0 1 0 0-.01M5.5 12a2 2 0 1 0 0-.01M14.5 17.5a2 2 0 1 0 0-.01M7.3 11l5.4-3.2M7.3 13l5.4 3.2',
  climate: 'M8 3.5a2 2 0 0 1 4 0v7.4a3.5 3.5 0 1 1-4 0zM10 12.5v-6',
  land: 'M2 16l5-8.5l3 4.5l2.5-3.5L18 16zM5.6 10.4l1.4 1l1.3-1.2',
  sea: 'M2.5 7c1.5-1 3-1 4.5 0s3 1 4.5 0s3-1 4.5 0M2.5 11c1.5-1 3-1 4.5 0s3 1 4.5 0s3-1 4.5 0M2.5 15c1.5-1 3-1 4.5 0s3 1 4.5 0s3-1 4.5 0',
  sky: 'M5.5 15a3.5 3.5 0 0 1 .6-6.9a4.5 4.5 0 0 1 8.6 1.2a2.9 2.9 0 0 1-.2 5.7z',
  night: 'M15.5 12.5a6.5 6.5 0 1 1-6-9.6a5 5 0 0 0 6 9.6',
  // Actions
  next: 'M3 10h14M11 4l6 6-6 6',
  prev: 'M17 10H3M9 4l-6 6 6 6',
  compare: 'M10 2.5v15M3.5 5.5h4v9h-4zM12.5 5.5h4v9h-4z',
  copy: 'M7 7h9.5v9.5H7zM4 13V4h9',
  link: 'M8.5 11.5a3 3 0 0 0 4.2 0l2.6-2.6a3 3 0 0 0-4.2-4.2l-.9.9M11.5 8.5a3 3 0 0 0-4.2 0l-2.6 2.6a3 3 0 0 0 4.2 4.2l.9-.9',
  download: 'M10 3v9.5M6 8.5l4 4l4-4M3.5 15v2h13v-2',
  upload: 'M10 12.5V3M6 7l4-4l4 4M3.5 15v2h13v-2',
  reset: 'M3.5 10a6.5 6.5 0 1 0 2-4.7M3.5 3v3.5H7',
  dice: 'M4 4h12v12H4zM7.2 7.2h.01M12.8 7.2h.01M10 10h.01M7.2 12.8h.01M12.8 12.8h.01',
  play: 'M6 4l10 6l-10 6z',
  pause: 'M6.5 4v12M13.5 4v12',
  plus: 'M10 4v12M4 10h12',
  minus: 'M4 10h12',
  remove: 'M5 5l10 10M15 5L5 15',
  on: 'M4 10.5l4 4l8-9',
  off: 'M4 10h12',
  chevron: 'M5.5 7.5L10 12l4.5-4.5',
  ring: 'M10 7a3 3 0 1 0 0 6a3 3 0 1 0 0-6M2 11.5c2 2 7 2.5 11 1s6-3.6 5-4.8c-.6-.6-2-.6-3.6-.2',
  star: 'M10 2.5l2.2 4.6l5 .7l-3.6 3.5l.9 5l-4.5-2.4l-4.5 2.4l.9-5l-3.6-3.5l5-.7z',
  search: 'M9 3.5a5.5 5.5 0 1 0 0 11a5.5 5.5 0 1 0 0-11M13 13l4 4',
  warning: 'M10 3l7.5 13.5h-15zM10 8.5v3.5M10 14.2h.01',
} as const
export type IconName = keyof typeof PATHS

/** An inline SVG icon, hidden from assistive technology; label the control instead. */
export function icon(name: IconName, className = 'icon'): SVGSVGElement {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  svg.setAttribute('viewBox', '0 0 20 20')
  svg.setAttribute('aria-hidden', 'true')
  svg.setAttribute('class', className)
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path')
  path.setAttribute('d', PATHS[name])
  svg.append(path)
  return svg
}
