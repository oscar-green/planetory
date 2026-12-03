import { parseWorld } from 'planetory'

export async function change(host, next) {
  next = parseWorld(next)
  if (host.system.canApplyLive(next)) {
    host.system.apply(next)
  } else {
    // replace keeps drawing the current system until the candidate's ready resolves.
    await host.replace(next, { liveColours: true })
  }
  return next
}
