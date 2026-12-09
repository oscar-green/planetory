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
  idle(() => void import('./planet.js'), { timeout: 2000 })
}
if (!(navigator as { connection?: { saveData?: boolean } }).connection?.saveData) {
  if (document.readyState === 'complete') later()
  else addEventListener('load', later, { once: true })
}
