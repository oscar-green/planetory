import { newWorld, worldFromJson, worldToJson, worldFromParams, worldToParams, WorldError } from 'planetory'
import { show } from '../host.js'
let world = newWorld('islands', 42)
const error = document.querySelector('#error')
try {
  if (new URLSearchParams(location.search).has('kind')) world = worldFromParams(new URLSearchParams(location.search))
} catch (problem) {
  error.textContent = problem.message
}
const host = await show(world)
const text = document.querySelector('#json')
text.value = worldToJson(world)
document.querySelector('#save').onclick = () => {
  text.value = worldToJson(world)
}
document.querySelector('#load').onclick = async () => {
  try {
    const next = worldFromJson(text.value)
    await host.replace(next)
    world = next
    error.textContent = ''
  } catch (problem) {
    error.textContent = problem instanceof WorldError ? problem.message : String(problem)
  }
}
document.querySelector('#address').onclick = () => {
  const query = worldToParams(world)
  query.set('mute', '1')
  history.replaceState(null, '', `?${query}`)
}
