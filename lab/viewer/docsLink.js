// The wizard creates its header during main.ts startup; keep its implementation independent.
const observer = new MutationObserver(() => {
  const actions = document.querySelector('.wz-actions')
  if (!actions) return
  const link = document.createElement('a')
  link.href = '/lab/docs/index.html?mute=1'
  link.textContent = 'Docs'
  link.style.cssText = 'color:inherit;text-decoration:none;padding:6px;white-space:nowrap;font-size:13px'
  actions.prepend(link)
  observer.disconnect()
})
observer.observe(document.body, { childList: true, subtree: true })
