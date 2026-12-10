// The landing page's script: the copy button now, the live planet once the page itself is up.
const copy = document.querySelector<HTMLButtonElement>('#copy')!
if (navigator.clipboard) {
  copy.hidden = false
  copy.addEventListener('click', async () => {
    await navigator.clipboard.writeText('npm install planetory three')
    copy.textContent = 'Copied'
    setTimeout(() => (copy.textContent = 'Copy'), 1600)
  })
}

/** A spinner beside the still, from the moment the planet is wanted until it shows or fails. */
const loading = document.querySelector<HTMLElement>('.loading-note')!
let planet: { live: Promise<void>; remove(): void } | undefined
/** Counts showings, so one overtaken by a hidden page leaves the next one's spinner alone. */
let showing = 0

async function show() {
  const mine = ++showing
  loading.hidden = false
  try {
    const { createPlanet } = await import('./planet.js')
    if (mine !== showing) return
    planet = createPlanet()
    await planet.live
  } catch (error) {
    // Without WebGL the page keeps its still picture.
    console.warn('Planetory could not draw the live planet.', error)
  } finally {
    if (mine === showing) loading.hidden = true
  }
}
function hide() {
  showing++
  loading.hidden = true
  planet?.remove()
  planet = undefined
}

/**
 * The planet waits for the page. Its code, three.js and the package are fetched
 * only after everything else has loaded and the browser has an idle moment;
 * until then, and for a visitor saving data, the still picture stands in.
 */
if (!(navigator as { connection?: { saveData?: boolean } }).connection?.saveData) {
  const idle = window.requestIdleCallback ?? ((run: () => void) => setTimeout(run, 200))
  const later = () => idle(() => void show(), { timeout: 2000 })
  if (document.readyState === 'complete') later()
  else addEventListener('load', later, { once: true })
  // A page kept for the back button holds no planet: leaving frees it, and coming back builds it again from the still.
  addEventListener('pagehide', hide)
  addEventListener('pageshow', event => {
    if (event.persisted) void show()
  })
}

// The "What it does" cards draw once their section is near; their code comes in its own chunk.
void import('./features.js').then(({ startFeatures }) => startFeatures())
