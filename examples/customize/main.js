import { show } from '../host.js'
import { islands, giant } from './worlds.js'
const host = await show(islands)
document.querySelector('#solid').onclick = () => host.replace(islands)
document.querySelector('#giant').onclick = () => host.replace(giant)
