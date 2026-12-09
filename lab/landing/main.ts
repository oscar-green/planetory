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

/**
 * The planet waits for the page. Its code, three.js and the package are fetched
 * only after everything else has loaded and the browser has an idle moment;
 * until then, and for a visitor saving data, the still picture stands in.
 */
function later() {
  const idle = window.requestIdleCallback ?? ((run: () => void) => setTimeout(run, 200))
  idle(
    () =>
      void import('./planet.js')
        .then(planet => planet.live)
        // Without WebGL the page keeps its still picture.
        .catch(error => console.warn('Planetory could not draw the live planet.', error))
        .finally(() => (loading.hidden = true)),
    { timeout: 2000 },
  )
}
/** A spinner beside the still, from now until the live planet shows or fails. */
const loading = document.querySelector<HTMLElement>('.loading-note')!
if (!(navigator as { connection?: { saveData?: boolean } }).connection?.saveData) {
  loading.hidden = false
  if (document.readyState === 'complete') later()
  else addEventListener('load', later, { once: true })
}
