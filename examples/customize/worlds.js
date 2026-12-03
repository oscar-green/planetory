import { newWorld, parseWorld } from 'planetory'

export const islands = parseWorld({
  ...newWorld('islands', 42),
  warmth: 0.9,
  moisture: 0.65,
  seaLevel: 0.55,
  plates: 18,
  cloudCover: 0.3,
  moons: 2,
  colors: { ocean: '#13677e', forest: '#456842', clouds: '#fff4e0' },
})
export const giant = parseWorld({
  ...newWorld('giant', 19),
  bands: 12,
  stormCount: 3,
  moons: 2,
  axisTilt: 28,
  rings: [{ inner: 1.4, outer: 2.4, opacity: 0.7, color: '#c8b89a' }],
  colors: { band1: '#634f43', band2: '#ab8560', band3: '#dec49a', band4: '#fff0d2' },
})
