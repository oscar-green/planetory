import { COLOR_FIELDS, NUMBER_FIELDS, parseWorld } from 'planetory'

// canApply checks colour-program support; also compare the preparation fields.
export function preparationKey(input) {
  const world = { ...parseWorld(input) }
  for (const field of NUMBER_FIELDS) if (field.live) delete world[field.key]
  delete world.rings
  world.colors = Object.fromEntries(Object.entries(world.colors ?? {}).filter(([key]) => !COLOR_FIELDS.find(f => f.key === key).live))
  return JSON.stringify(world)
}
export async function change(host, previous, next) {
  next = parseWorld(next)
  if (preparationKey(previous) === preparationKey(next) && host.system.canApply(next)) {
    host.system.apply(next)
  } else {
    // replace keeps drawing the current system until the candidate's ready resolves.
    await host.replace(next, { liveColours: true })
  }
  return next
}
